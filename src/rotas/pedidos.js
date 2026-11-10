/*
 * Um pedido precisa manter itens, valores e estoque consistentes.
 * A transação agrupa as gravações; FOR UPDATE impede alterações concorrentes no estoque.
 * Os preços e descontos são recalculados no servidor, usando os dados do banco.
 * O pagamento é simulado: Pix e boleto ficam pendentes até o vencimento, e o cartão é aprovado na hora.
 */
// Finalização de pedidos, detalhes e histórico do cliente.
const express = require('express');
const db = require('../banco/conexao');
const { texto, emailValido, telefoneValido, validarEndereco } = require('../utils/validacao');
const { limparCacheVendas } = require('../utils/catalogo');
const { calcularCarrinho, ErroCarrinho } = require('../utils/precos');
const { cpfValido, formatarCpf, validarCartao, prepararPagamento, expirarPagamentos, NOMES_BANDEIRAS } = require('../utils/pagamentos');
const { salvarEnderecoDoPedido } = require('./enderecos');
const { exigirLogin } = require('../middlewares/autenticacao');
const { limiteRastreio } = require('../middlewares/limites');
const { registrarStatus, carregarHistoricos } = require('../utils/historico');
const { cancelarPedido, ErroCancelamento } = require('../utils/cancelamento');
const { registrarUso, creditarPedido } = require('../utils/cashback');

const router = express.Router();

// Valida os dados do formulário de finalização (as mesmas regras do navegador)
function validarPedido(body) {
  const endereco = validarEndereco(body);
  const d = {
    nome: texto(body.nome, 120),
    email: texto(body.email, 160).toLowerCase(),
    telefone: texto(body.telefone, 20),
    cpf: texto(body.cpf, 14),
    ...endereco.dados,
    pagamento: texto(body.pagamento, 10)
  };
  const erros = { ...endereco.erros };
  if (d.nome.length < 3) erros.nome = 'Informe o nome completo.';
  if (!emailValido(d.email)) erros.email = 'Informe um e-mail válido.';
  if (!telefoneValido(d.telefone)) erros.telefone = 'Informe um telefone com DDD.';
  if (!cpfValido(d.cpf)) erros.cpf = 'Informe um CPF válido.';
  else d.cpf = formatarCpf(d.cpf);
  if (!['pix', 'cartao', 'boleto'].includes(d.pagamento)) erros.pagamento = 'Escolha a forma de pagamento.';
  return { dados: d, erros };
}

// Texto curto com as promoções aplicadas, guardado no pedido (ex.: "Kit AC/DC (1x); Leve 3 camisetas (15%)").
function resumoPromocoes(c) {
  return [...c.kits.map(k => `${k.nome} (${k.vezes}x)`), ...c.progressivo.map(r => `${r.nome} (${r.percentual}%)`)].join('; ').slice(0, 255);
}

// Informações de pagamento enviadas ao cliente (nunca há dados completos do cartão no banco).
function dadosPagamento(p) {
  return {
    forma: p.forma_pagamento,
    situacao: p.situacao_pagamento,
    expiraEm: p.pagamento_expira_em,
    pagoEm: p.pago_em,
    codigo: p.situacao_pagamento === 'pendente' ? p.pagamento_codigo : null,
    cartaoFinal: p.cartao_final,
    bandeira: p.cartao_bandeira ? NOMES_BANDEIRAS[p.cartao_bandeira] || p.cartao_bandeira : null,
    parcelas: p.parcelas
  };
}

// Itens de vários pedidos em uma consulta, com a imagem e o slug atuais do produto.
async function anexarItens(pedidos) {
  if (!pedidos.length) return;
  const [itens] = await db.query(
    `SELECT i.pedido_id, i.produto_id, i.nome_produto, i.tamanho, i.quantidade, i.preco_unitario,
            p.imagem, p.slug
       FROM itens_pedido i JOIN produtos p ON p.id = i.produto_id
      WHERE i.pedido_id IN (?)`, [pedidos.map(p => p.id)]
  );
  const historicos = await carregarHistoricos(db, pedidos.map(p => p.id));
  for (const p of pedidos) { p.itens = itens.filter(i => i.pedido_id === p.id); p.historico = historicos.get(p.id) || []; }
}

// GET /api/pedidos -> histórico do cliente logado
router.get('/', exigirLogin, async (req, res) => {
  await expirarPagamentos(db);
  const [pedidos] = await db.query(
    `SELECT id, total, subtotal, frete, desconto_promocoes, promocoes, desconto, desconto_pagamento, cashback_usado, cashback_ganho, juros, parcelas, cupom, status,
            forma_pagamento, situacao_pagamento, pagamento_expira_em, pago_em, criado_em, cidade, uf, prazo_min, prazo_max, codigo_rastreio
       FROM pedidos WHERE usuario_id = ? ORDER BY criado_em DESC`, [req.session.usuario.id]
  );
  await anexarItens(pedidos);
  res.json(pedidos);
});

// GET /api/pedidos/:id -> detalhes para a página de confirmação (apenas do próprio cliente)
router.get('/:id', exigirLogin, async (req, res) => {
  await expirarPagamentos(db);
  const [[p]] = await db.query('SELECT * FROM pedidos WHERE id = ? AND usuario_id = ?', [req.params.id, req.session.usuario.id]);
  if (!p) return res.status(404).json({ erro: 'Pedido não encontrado.' });
  await anexarItens([p]);
  res.json({
    id: p.id, criadoEm: p.criado_em, status: p.status, codigoRastreio: p.codigo_rastreio, historico: p.historico,
    cliente: { nome: p.nome_cliente, email: p.email, telefone: p.telefone, cpf: p.cpf },
    entrega: { cep: p.cep, endereco: p.endereco, numero: p.numero, complemento: p.complemento, bairro: p.bairro, cidade: p.cidade, uf: p.uf, prazoMin: p.prazo_min, prazoMax: p.prazo_max },
    valores: { subtotal: p.subtotal, descontoPromocoes: p.desconto_promocoes, promocoes: p.promocoes, desconto: p.desconto, cupom: p.cupom, descontoPagamento: p.desconto_pagamento, cashbackUsado: p.cashback_usado, cashbackGanho: p.cashback_ganho, frete: p.frete, juros: p.juros, total: p.total },
    pagamento: dadosPagamento(p),
    itens: p.itens
  });
});

// POST /api/pedidos/rastrear { numero, email } -> acompanhamento sem login.
// Exige o e-mail do pedido e devolve só o necessário (situação, datas, rastreio e itens), sem endereço ou CPF.
// A mesma resposta para número ou e-mail errados não revela se o pedido existe.
router.post('/rastrear', limiteRastreio, async (req, res) => {
  await expirarPagamentos(db);
  const numero = parseInt(String(req.body.numero || '').replace(/\D/g, ''), 10) || 0;
  const email = texto(req.body.email, 160).toLowerCase();
  const erros = {};
  if (!numero) erros.numero = 'Informe o número do pedido.';
  if (!emailValido(email)) erros.email = 'Informe o e-mail usado na compra.';
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  const [[p]] = await db.query(
    `SELECT id, status, criado_em, cidade, uf, prazo_min, prazo_max, codigo_rastreio, situacao_pagamento, pago_em, forma_pagamento
       FROM pedidos WHERE id = ? AND LOWER(email) = ?`, [numero, email]
  );
  if (!p) return res.status(404).json({ erro: 'Não encontramos um pedido com esse número e e-mail. Confira os dados da confirmação da compra.' });
  await anexarItens([p]);
  res.json({
    id: p.id, status: p.status, criadoEm: p.criado_em, destino: `${p.cidade}/${p.uf}`,
    prazo: p.prazo_max ? { min: p.prazo_min, max: p.prazo_max } : null, codigoRastreio: p.codigo_rastreio,
    pagamento: { situacao: p.situacao_pagamento, pagoEm: p.pago_em, forma: p.forma_pagamento },
    historico: p.historico, itens: p.itens.map(i => ({ nome: i.nome_produto, tamanho: i.tamanho, quantidade: i.quantidade, imagem: i.imagem, slug: i.slug }))
  });
});

// POST /api/pedidos/:id/pagar -> simula a confirmação do Pix ou do boleto (projeto acadêmico)
router.post('/:id/pagar', exigirLogin, async (req, res) => {
  await expirarPagamentos(db);
  const [r] = await db.query(
    `UPDATE pedidos SET situacao_pagamento = 'aprovado', pago_em = NOW()
      WHERE id = ? AND usuario_id = ? AND situacao_pagamento = 'pendente' AND pagamento_expira_em > NOW()`,
    [req.params.id, req.session.usuario.id]
  );
  if (!r.affectedRows) return res.status(409).json({ erro: 'Este pedido não tem pagamento pendente (ou o prazo já venceu).' });
  // Com o pagamento aprovado, o cashback do pedido entra no saldo do cliente.
  const creditado = await creditarPedido(db, parseInt(req.params.id, 10) || 0);
  res.json({ mensagem: creditado ? 'Pagamento confirmado! O cashback já está no seu saldo. (simulação)' : 'Pagamento confirmado! (simulação)' });
});

// POST /api/pedidos/:id/cancelar -> o cliente cancela um pedido seu que ainda não foi enviado
router.post('/:id/cancelar', exigirLogin, async (req, res) => {
  // Um Pix ou boleto vencido é cancelado antes, para a resposta refletir a situação real.
  await expirarPagamentos(db);
  const conn = await db.getConnection();
  try {
    // Status, histórico, estoque e cupom mudam juntos: uma falha desfaz o conjunto inteiro.
    await conn.beginTransaction();
    const { estornado } = await cancelarPedido(conn, parseInt(req.params.id, 10) || 0, req.session.usuario.id);
    await conn.commit();
    limparCacheVendas();
    res.json({
      mensagem: estornado
        ? 'Pedido cancelado. O valor pago será estornado (simulação) e os itens voltaram ao estoque.'
        : 'Pedido cancelado. Nenhum valor foi cobrado e os itens voltaram ao estoque.',
      estornado
    });
  } catch (err) {
    await conn.rollback();
    if (err instanceof ErroCancelamento) return res.status(err.status).json({ erro: err.message });
    throw err;
  } finally {
    conn.release();
  }
});

// POST /api/pedidos -> registra o pedido e dá baixa no estoque (pagamento simulado)
router.post('/', exigirLogin, async (req, res) => {
  const { dados, erros } = validarPedido(req.body);
  // Cartão: número e validade são conferidos aqui e descartados; o CVV nem chega ao servidor.
  let cartao = null;
  if (dados.pagamento === 'cartao') {
    cartao = validarCartao(req.body.cartaoNumero, req.body.cartaoValidade);
    Object.assign(erros, cartao.erros);
  }
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });

  const conn = await db.getConnection();
  try {
    // Pedido, itens, estoque e uso do cupom pertencem à mesma transação: uma falha desfaz o conjunto inteiro.
    await conn.beginTransaction();

    // FOR UPDATE trava a conta até o fim: dois pedidos simultâneos não gastam o mesmo saldo de cashback.
    const [[usuario]] = await conn.query('SELECT bloqueado FROM usuarios WHERE id = ? FOR UPDATE', [req.session.usuario.id]);
    if (!usuario || usuario.bloqueado) {
      await conn.rollback();
      return res.status(403).json({ erro: 'Sua conta não pode realizar pedidos no momento.' });
    }

    // O motor de preços recalcula tudo com os dados do banco, travando produtos, tamanhos e cupom.
    // Os preços e descontos nunca vêm do navegador.
    let calculo;
    try {
      calculo = await calcularCarrinho(conn, {
        itens: req.body.itens,
        cupom: req.body.cupom ? texto(req.body.cupom, 20) : null,
        uf: dados.uf,
        pagamento: dados.pagamento,
        parcelas: req.body.parcelas,
        usarCashback: req.body.usarCashback === true,
        email: dados.email,
        usuario: req.session.usuario
      }, { estrito: true });
    } catch (err) {
      await conn.rollback();
      if (err instanceof ErroCarrinho) return res.status(err.status).json({ erro: err.message, campos: err.campos || {} });
      throw err;
    }
    const { itens, subtotal, frete } = calculo;
    // Cupom sem benefício (frete já grátis) não é gravado: o cliente não perde o direito de usá-lo.
    const cupom = calculo.cupom && !calculo.cupom.semEfeito ? calculo.cupom : null;

    const [r] = await conn.query(
      `INSERT INTO pedidos (usuario_id, nome_cliente, email, telefone, cpf, cep, endereco, numero, complemento,
         bairro, cidade, uf, forma_pagamento, subtotal, frete, desconto_promocoes, promocoes, cupom, desconto, desconto_pagamento,
         parcelas, juros, total, prazo_min, prazo_max)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.session.usuario.id, dados.nome, dados.email, dados.telefone, dados.cpf, dados.cep, dados.endereco, dados.numero,
        dados.complemento || null, dados.bairro, dados.cidade, dados.uf, dados.pagamento, subtotal, frete.valor,
        calculo.descontoPromocoes, resumoPromocoes(calculo) || null,
        cupom ? cupom.codigo : null, cupom ? calculo.descontoCupom : 0, calculo.descontoPagamento,
        calculo.parcelasEscolhidas, calculo.juros, calculo.total, frete.prazo.min, frete.prazo.max]
    );
    const pedidoId = r.insertId;
    await registrarStatus(conn, pedidoId, 'recebido');

    // O código do Pix e a linha do boleto usam o número do pedido, por isso são gravados logo depois.
    const pg = prepararPagamento(dados.pagamento, pedidoId, calculo.total, cartao);
    await conn.query(
      `UPDATE pedidos SET situacao_pagamento = ?, pagamento_expira_em = ?, pagamento_codigo = ?,
              cartao_final = ?, cartao_bandeira = ?, pago_em = ? WHERE id = ?`,
      [pg.situacao, pg.expiraEm || null, pg.codigo || null, pg.cartaoFinal || null, pg.cartaoBandeira || null, pg.pagoEm || null, pedidoId]
    );

    // Cashback: o saldo usado sai do extrato agora; o crédito entra quando o pagamento é aprovado
    // (no cartão, já nesta transação).
    await conn.query('UPDATE pedidos SET cashback_usado = ?, cashback_ganho = ? WHERE id = ?', [calculo.cashback.usado, calculo.cashback.ganho, pedidoId]);
    await registrarUso(conn, req.session.usuario.id, pedidoId, calculo.cashback.usado);
    await creditarPedido(conn, pedidoId);

    for (const i of itens) {
      await conn.query(
        `INSERT INTO itens_pedido (pedido_id, produto_id, variacao_id, nome_produto, tamanho, quantidade, preco_unitario)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [pedidoId, i.id, i.variacaoId, i.nome, i.tamanho, i.quantidade, i.preco]
      );
      if (i.variacaoId) {
        await conn.query('UPDATE produto_variacoes SET estoque = estoque - ? WHERE id = ?', [i.quantidade, i.variacaoId]);
      }
      // O total do produto continua sendo a soma dos tamanhos, atualizado na mesma transação.
      await conn.query('UPDATE produtos SET estoque = estoque - ? WHERE id = ?', [i.quantidade, i.id]);
    }
    if (cupom) {
      await conn.query(
        'INSERT INTO cupons_uso (cupom_id, pedido_id, usuario_id, email, desconto) VALUES (?, ?, ?, ?, ?)',
        [cupom.id, pedidoId, req.session.usuario.id, dados.email, cupom.desconto]
      );
    }

    // Conta do cliente: guarda o CPF (se ainda não tinha) e, se pedido, o endereço de entrega.
    await conn.query('UPDATE usuarios SET cpf = ? WHERE id = ? AND cpf IS NULL', [dados.cpf, req.session.usuario.id]);
    if (req.body.salvarEndereco) {
      await salvarEnderecoDoPedido(conn, req.session.usuario.id, dados, !!req.body.enderecoPadrao);
    }
    // O carrinho salvo na conta é esvaziado junto com o pedido.
    await conn.query('DELETE FROM carrinhos WHERE usuario_id = ?', [req.session.usuario.id]);

    // Depois de todas as gravações, confirma conjuntamente o pedido, seus itens e a baixa do estoque.
    await conn.commit();
    if (!req.session.usuario.cpf) req.session.usuario.cpf = dados.cpf;
    limparCacheVendas();
    res.status(201).json({ mensagem: 'Pedido registrado com sucesso!', pedido: { id: pedidoId, total: calculo.total } });
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    // Devolve a conexão ao pool mesmo quando houve erro, evitando esgotar as conexões.
    conn.release();
  }
});

module.exports = router;
