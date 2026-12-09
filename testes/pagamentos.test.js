/*
 * Testes dos pagamentos simulados (src/utils/pagamentos.js) e do cancelamento de pedidos
 * (src/utils/cancelamento.js): CPF, cartão, Pix, boleto, vencimento e devolução ao estoque.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  cpfValido, formatarCpf, luhn, detectarBandeira, validarCartao, gerarPix, gerarLinhaDigitavel, prepararPagamento, expirarPagamentos
} = require('../src/utils/pagamentos');
const { cancelarPedido, ErroCancelamento } = require('../src/utils/cancelamento');
const { bancoFalso } = require('./apoio/banco-falso');

// ------------------------------------------------------------------ CPF e cartão
test('cpfValido confere os dígitos verificadores', () => {
  assert.ok(cpfValido('529.982.247-25'));
  assert.ok(cpfValido('52998224725'));
  assert.ok(!cpfValido('529.982.247-26'));
  assert.ok(!cpfValido('111.111.111-11')); // dígitos repetidos passam na conta, mas não existem
  assert.ok(!cpfValido('123'));
  assert.equal(formatarCpf('52998224725'), '529.982.247-25');
});

test('luhn e bandeira reconhecem os números de teste das bandeiras', () => {
  const numeros = {
    4111111111111111: 'visa', 5555555555554444: 'mastercard', 378282246310005: 'amex',
    30569309025904: 'diners', 6062825624254001: 'hipercard', 6362970000457013: 'elo'
  };
  for (const [numero, bandeira] of Object.entries(numeros)) {
    assert.ok(luhn(numero), numero);
    assert.equal(detectarBandeira(numero), bandeira);
  }
  assert.ok(!luhn('4111111111111112'));
  assert.equal(detectarBandeira('9999999999999995'), null);
});

test('validarCartao guarda só o final e a bandeira', () => {
  const ok = validarCartao('4111 1111 1111 1111', '12/99');
  assert.deepEqual(ok, { erros: {}, final: '1111', bandeira: 'visa' });

  assert.ok(validarCartao('4111 1111 1111 1112', '12/99').erros.cartaoNumero);
  assert.match(validarCartao('9999999999999995', '12/99').erros.cartaoNumero, /Bandeira não aceita/);
  assert.ok(validarCartao('4111111111111111', '01/20').erros.cartaoValidade); // vencido
  assert.ok(validarCartao('4111111111111111', '13/99').erros.cartaoValidade); // mês inexistente
  assert.ok(validarCartao('4111111111111111', '1299').erros.cartaoValidade);
});

// ------------------------------------------------------------------ Pix e boleto
test('gerarPix monta o BR Code com o valor, o número do pedido e o CRC', () => {
  const codigo = gerarPix(42, 123.45);
  assert.ok(codigo.startsWith('000201'));
  assert.ok(codigo.includes('5406123.45'));
  assert.ok(codigo.includes('RIFF000042'));
  assert.match(codigo, /6304[0-9A-F]{4}$/);
  // O CRC depende do conteúdo: outro valor gera outro código de verificação.
  assert.notEqual(codigo.slice(-4), gerarPix(42, 123.46).slice(-4));
});

test('linha digitável do boleto tem os 47 dígitos do padrão e termina com o valor', () => {
  const linha = gerarLinhaDigitavel(42, 150.5, new Date(2026, 10, 12, 23, 59, 59));
  assert.match(linha, /^\d{5}\.\d{5} \d{5}\.\d{6} \d{5}\.\d{6} \d \d{14}$/);
  assert.equal(linha.replace(/\D/g, '').length, 47);
  assert.ok(linha.endsWith('0000015050'));
});

test('prepararPagamento: Pix e boleto ficam pendentes, cartão é aprovado na hora', () => {
  const agora = Date.now();
  const pix = prepararPagamento('pix', 1, 100);
  assert.equal(pix.situacao, 'pendente');
  const minutos = (pix.expiraEm.getTime() - agora) / 60000;
  assert.ok(minutos > 29 && minutos < 31);

  const boleto = prepararPagamento('boleto', 1, 100);
  assert.equal(boleto.situacao, 'pendente');
  assert.ok(![0, 6].includes(boleto.expiraEm.getDay())); // vence em dia útil
  assert.equal(boleto.expiraEm.getHours(), 23);

  const cartao = prepararPagamento('cartao', 1, 100, { final: '1111', bandeira: 'visa' });
  assert.equal(cartao.situacao, 'aprovado');
  assert.equal(cartao.cartaoFinal, '1111');
  assert.equal(cartao.codigo, undefined);
});

// ------------------------------------------------------------------ Cancelamento
// Pedido do cliente 1: duas camisetas P, um vinil e um cupom usado.
function lojaComPedido(pedido = {}) {
  return bancoFalso({
    produtos: [{ id: 1, estoque: 3 }, { id: 2, estoque: 0 }],
    variacoes: [{ id: 11, produto_id: 1, tamanho: 'P', estoque: 1 }],
    pedidos: [{ id: 10, usuario_id: 1, status: 'recebido', situacao_pagamento: 'pendente', pagamento_expira_em: new Date(Date.now() + 60000), ...pedido }],
    itensPedido: [
      { pedido_id: 10, produto_id: 1, variacao_id: 11, quantidade: 2 },
      { pedido_id: 10, produto_id: 2, variacao_id: null, quantidade: 1 }
    ],
    usosCupom: [{ cupom_id: 1, pedido_id: 10, usuario_id: 1, email: 'fa@rock.com' }, { cupom_id: 1, pedido_id: 99, usuario_id: 2, email: 'x@x.com' }]
  });
}

// Confere a recusa e garante que nada foi alterado.
async function recusa(pedido, pedidoId, usuarioId, codigo) {
  const db = lojaComPedido(pedido);
  const antes = JSON.stringify(db.dados);
  await assert.rejects(cancelarPedido(db, pedidoId, usuarioId), err => err instanceof ErroCancelamento && err.status === codigo);
  assert.equal(JSON.stringify(db.dados), antes);
}

test('cancelar pedido não pago: estoque e cupom voltam, sem estorno', async () => {
  const db = lojaComPedido();
  const r = await cancelarPedido(db, 10, 1);

  assert.deepEqual(r, { estornado: false });
  assert.equal(db.dados.pedidos[0].status, 'cancelado');
  assert.equal(db.dados.pedidos[0].situacao_pagamento, 'cancelado');
  assert.equal(db.dados.produtos[0].estoque, 5); // 3 + 2
  assert.equal(db.dados.variacoes[0].estoque, 3); // tamanho P: 1 + 2
  assert.equal(db.dados.produtos[1].estoque, 1);
  assert.deepEqual(db.dados.usosCupom.map(u => u.pedido_id), [99]); // só o uso deste pedido sai
  assert.deepEqual(db.dados.historico, [{ pedido_id: 10, status: 'cancelado' }]);
  assert.ok(db.consultas[0].endsWith('FOR UPDATE'));
});

test('cancelar pedido já pago marca o pagamento como estornado', async () => {
  const db = lojaComPedido({ status: 'em_separacao', situacao_pagamento: 'aprovado' });
  const r = await cancelarPedido(db, 10, 1);
  assert.deepEqual(r, { estornado: true });
  assert.equal(db.dados.pedidos[0].situacao_pagamento, 'estornado');
  assert.equal(db.dados.produtos[0].estoque, 5);
});

test('o painel (usuarioId null) cancela o pedido de qualquer cliente, com as mesmas regras', async () => {
  const db = lojaComPedido({ usuario_id: 7 });
  const r = await cancelarPedido(db, 10, null);
  assert.deepEqual(r, { estornado: false });
  assert.equal(db.dados.pedidos[0].status, 'cancelado');
  assert.equal(db.dados.produtos[0].estoque, 5);
  // Depois de enviado, nem o painel cancela.
  await recusa({ status: 'enviado', situacao_pagamento: 'aprovado' }, 10, null, 409);
  await recusa({}, 999, null, 404);
});

test('pedido enviado, entregue ou já cancelado não pode ser cancelado', async () => {
  await recusa({ status: 'enviado', situacao_pagamento: 'aprovado' }, 10, 1, 409);
  await recusa({ status: 'entregue', situacao_pagamento: 'aprovado' }, 10, 1, 409);
  await recusa({ status: 'cancelado', situacao_pagamento: 'expirado' }, 10, 1, 409);
});

test('pedido de outra conta ou inexistente responde 404', async () => {
  await recusa({}, 10, 2, 404);
  await recusa({}, 999, 1, 404);
});

test('Pix vencido cancela o pedido, devolve o estoque e libera o cupom', async () => {
  const db = lojaComPedido({ pagamento_expira_em: new Date(Date.now() - 60000) });
  assert.equal(await expirarPagamentos(db), 1);

  assert.equal(db.dados.pedidos[0].status, 'cancelado');
  assert.equal(db.dados.pedidos[0].situacao_pagamento, 'expirado');
  assert.equal(db.dados.produtos[0].estoque, 5);
  assert.equal(db.dados.variacoes[0].estoque, 3);
  assert.deepEqual(db.dados.usosCupom.map(u => u.pedido_id), [99]);
  assert.deepEqual(db.transacoes, { iniciadas: 1, confirmadas: 1, desfeitas: 0, liberadas: 1 });

  // Na segunda passada não há mais nada pendente: o estoque não é devolvido de novo.
  assert.equal(await expirarPagamentos(db), 0);
  assert.equal(db.dados.produtos[0].estoque, 5);
});

test('pagamento dentro do prazo não é cancelado', async () => {
  const db = lojaComPedido();
  assert.equal(await expirarPagamentos(db), 0);
  assert.equal(db.dados.pedidos[0].status, 'recebido');
});
