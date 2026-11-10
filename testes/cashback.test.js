/*
 * Testes do cashback (src/utils/cashback.js) e do seu efeito no motor de preços e no cancelamento.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { LIMITE_USO, saldoDoCliente, calcularCashback, registrarUso, creditarPedido, reverterPedido } = require('../src/utils/cashback');
const { calcularCarrinho } = require('../src/utils/precos');
const { cancelarPedido } = require('../src/utils/cancelamento');
const { limparCacheRegras } = require('../src/utils/regras');
const { limparCacheCampanhas } = require('../src/utils/catalogo');
const { limparCachePromocoes } = require('../src/utils/promocoes');
const { bancoFalso } = require('./apoio/banco-falso');

test.beforeEach(() => { limparCacheRegras(); limparCacheCampanhas(); limparCachePromocoes(); });

const credito = (valor, usuario_id = 1, pedido_id = 90) => ({ usuario_id, pedido_id, tipo: 'credito', valor });
// Um pôster de R$ 50 e um vinil de R$ 200, sem tamanhos.
const loja = (extra = {}) => bancoFalso({
  produtos: [
    { id: 1, slug: 'poster', nome: 'Pôster', banda: 'AC/DC', imagem: 'a.jpg', categoria_id: 4, preco: 50, preco_promocional: null, promocao_fim: null, tem_tamanhos: 0, estoque: 9, ativo: 1 },
    { id: 2, slug: 'vinil', nome: 'Vinil', banda: 'Queen', imagem: 'b.jpg', categoria_id: 2, preco: 200, preco_promocional: null, promocao_fim: null, tem_tamanhos: 0, estoque: 9, ativo: 1 }
  ],
  ...extra
});
const USUARIO = { id: 1, email: 'fa@rock.com' };

// ------------------------------------------------------------------ Contas
test('ganho é o percentual dos produtos pagos; sem usar saldo, nada é abatido', () => {
  assert.deepEqual(calcularCashback(200, 30, false, 5), { percentual: 5, saldo: 30, maximo: 30, usado: 0, ganho: 10 });
});

test('o saldo usado não passa do limite dos produtos e não gera novo cashback', () => {
  assert.equal(LIMITE_USO, 50);
  const c = calcularCashback(100, 80, true, 5);
  assert.equal(c.maximo, 50); // metade de R$ 100
  assert.equal(c.usado, 50);
  assert.equal(c.ganho, 2.5); // 5% dos R$ 50 pagos de fato
  assert.equal(calcularCashback(100, 12.34, true, 5).usado, 12.34); // saldo menor que o limite
});

test('percentual zero desliga o ganho, e o limite é arredondado para baixo', () => {
  assert.equal(calcularCashback(200, 0, false, 0).ganho, 0);
  assert.equal(calcularCashback(33.33, 100, true, 5).usado, 16.66); // metade seria 16,665
});

// ------------------------------------------------------------------ Saldo e extrato
test('saldo é a soma do extrato do cliente e nunca fica negativo', async () => {
  const db = bancoFalso({ cashback: [credito(10), { usuario_id: 1, pedido_id: 91, tipo: 'uso', valor: -4 }, credito(99, 2)] });
  assert.equal(await saldoDoCliente(db, 1), 6);
  assert.equal(await saldoDoCliente(db, 3), 0);
  assert.equal(await saldoDoCliente(bancoFalso({ cashback: [{ usuario_id: 1, pedido_id: 9, tipo: 'estorno', valor: -5 }] }), 1), 0);
});

test('o crédito do pedido entra uma única vez, e só com o pagamento aprovado', async () => {
  const db = bancoFalso({ pedidos: [{ id: 10, usuario_id: 1, cashback_ganho: 7.5, situacao_pagamento: 'pendente' }] });
  assert.equal(await creditarPedido(db, 10), false); // Pix ainda não pago
  db.dados.pedidos[0].situacao_pagamento = 'aprovado';
  assert.equal(await creditarPedido(db, 10), true);
  assert.equal(await creditarPedido(db, 10), false); // segunda chamada não duplica
  assert.equal(await saldoDoCliente(db, 1), 7.5);
});

test('registrarUso lança o valor negativo e ignora valor zero', async () => {
  const db = bancoFalso({ cashback: [credito(20)] });
  await registrarUso(db, 1, 10, 0);
  await registrarUso(db, 1, 10, 8);
  assert.equal(db.dados.cashback.length, 2);
  assert.equal(await saldoDoCliente(db, 1), 12);
});

test('reverter um pedido devolve o saldo usado e retira o crédito recebido', async () => {
  const db = bancoFalso({ cashback: [credito(20), { usuario_id: 1, pedido_id: 10, tipo: 'uso', valor: -8 }, credito(3, 1, 10)] });
  assert.equal(await saldoDoCliente(db, 1), 15);
  await reverterPedido(db, 10);
  assert.deepEqual(db.dados.cashback.slice(-2).map(m => [m.tipo, m.valor]), [['devolucao', 8], ['estorno', -3]]);
  assert.equal(await saldoDoCliente(db, 1), 20); // como se o pedido 10 não tivesse existido
});

// ------------------------------------------------------------------ No carrinho e no pedido
test('carrinho informa o ganho e o saldo; o total só muda quando o cliente pede para usar', async () => {
  const entrada = { itens: [{ id: 2, quantidade: 1 }], uf: 'MG', usuario: USUARIO };
  const semUsar = await calcularCarrinho(loja({ cashback: [credito(30)] }), entrada);
  assert.equal(semUsar.cashback.saldo, 30);
  assert.equal(semUsar.cashback.usado, 0);
  assert.equal(semUsar.cashback.ganho, 10);
  assert.equal(semUsar.total, 214.9);

  const usando = await calcularCarrinho(loja({ cashback: [credito(30)] }), { ...entrada, usarCashback: true });
  assert.equal(usando.cashback.usado, 30);
  assert.equal(usando.cashback.ganho, 8.5); // 5% de 170
  assert.equal(usando.total, 184.9);
});

test('visitante sem login vê quanto ganharia, sem saldo para usar', async () => {
  const c = await calcularCarrinho(loja({ cashback: [credito(30)] }), { itens: [{ id: 2, quantidade: 1 }], usarCashback: true });
  assert.equal(c.cashback.saldo, 0);
  assert.equal(c.cashback.usado, 0);
  assert.equal(c.cashback.ganho, 10);
});

test('no Pix, o desconto vem antes do saldo; o frete nunca é pago com cashback', async () => {
  const c = await calcularCarrinho(loja({ cashback: [credito(500)] }),
    { itens: [{ id: 1, quantidade: 1 }], uf: 'MG', pagamento: 'pix', usuario: USUARIO, usarCashback: true });
  assert.equal(c.descontoPagamento, 2.5); // 5% de 50
  assert.equal(c.cashback.usado, 23.75); // metade de 47,50
  assert.equal(c.total, 38.65); // 47,50 - 23,75 + 14,90 de frete
  assert.equal(c.pix.total, 38.65);
});

test('no cartão, as parcelas são calculadas sobre o valor já sem o saldo usado', async () => {
  const c = await calcularCarrinho(loja({ cashback: [credito(40)] }),
    { itens: [{ id: 2, quantidade: 1 }], uf: 'MG', pagamento: 'cartao', parcelas: 2, usuario: USUARIO, usarCashback: true });
  assert.equal(c.total, 174.9); // 200 - 40 + 14,90
  assert.equal(c.parcelas[1].valor, 87.45);
  assert.equal(c.juros, 0);
});

test('cancelar um pedido desfaz o cashback junto com o estoque', async () => {
  const db = bancoFalso({
    produtos: [{ id: 1, estoque: 0 }],
    pedidos: [{ id: 10, usuario_id: 1, status: 'recebido', situacao_pagamento: 'aprovado', cashback_ganho: 3 }],
    itensPedido: [{ pedido_id: 10, produto_id: 1, variacao_id: null, quantidade: 1 }],
    cashback: [credito(20), { usuario_id: 1, pedido_id: 10, tipo: 'uso', valor: -8 }, credito(3, 1, 10)]
  });
  await cancelarPedido(db, 10, 1);
  assert.equal(db.dados.produtos[0].estoque, 1);
  assert.equal(await saldoDoCliente(db, 1), 20);
});
