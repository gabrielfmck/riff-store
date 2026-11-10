/*
 * Cálculo do carrinho, frete e carrinho salvo na conta. O navegador guarda uma cópia do
 * carrinho, mas os valores exibidos (preços, cupom, frete, Pix, parcelas e total) vêm sempre daqui.
 */
const express = require('express');
const db = require('../banco/conexao');
const { texto } = require('../utils/validacao');
const { calcularCarrinho, calcularFrete, ufDoCep, sugestoesFreteGratis, UFS } = require('../utils/precos');
const { carregarRegras } = require('../utils/regras');
const { exigirLogin } = require('../middlewares/autenticacao');
const { limiteCupomNoCarrinho } = require('../middlewares/limites');

const router = express.Router();

// Dados do carrinho recebidos do navegador; preços e descontos nunca vêm dele.
function lerEntrada(req) {
  return {
    itens: req.body.itens,
    cupom: texto(req.body.cupom, 20),
    cep: texto(req.body.cep, 9),
    uf: texto(req.body.uf, 2).toUpperCase(),
    pagamento: texto(req.body.pagamento, 10),
    parcelas: req.body.parcelas,
    email: texto(req.body.email, 160),
    usarCashback: req.body.usarCashback === true,
    usuario: req.session.usuario || null
  };
}

// POST /api/carrinho/calcular -> valores atuais do carrinho e sugestões para o frete grátis
router.post('/carrinho/calcular', limiteCupomNoCarrinho, async (req, res) => {
  const resultado = await calcularCarrinho(db, lerEntrada(req));
  const sugestoes = await sugestoesFreteGratis(db, resultado.freteGratis.falta, resultado.itens.map(i => i.id));
  res.json({ ...resultado, sugestoes });
});

// GET /api/frete?cep=00000-000&subtotal=100 -> valor e prazo para o CEP (página de produto e carrinho)
router.get('/frete', async (req, res) => {
  const uf = UFS.includes(texto(req.query.uf, 2).toUpperCase()) ? texto(req.query.uf, 2).toUpperCase() : ufDoCep(req.query.cep);
  if (!uf) return res.status(400).json({ erro: 'Informe um CEP válido, com 8 números.', campos: { cep: 'CEP inválido.' } });
  const subtotal = Math.max(0, parseFloat(req.query.subtotal) || 0);
  res.json(calcularFrete(uf, subtotal, await carregarRegras(db)));
});

// ------------------------------------------------------------------ Carrinho salvo na conta
// O carrinho do cliente logado fica na tabela carrinhos; o navegador guarda uma cópia.

// Itens recebidos do navegador: só id, tamanho e quantidade (repetidos são somados, até 20).
function lerItens(lista) {
  const itens = new Map();
  for (const it of (Array.isArray(lista) ? lista.slice(0, 50) : [])) {
    const id = parseInt(it.id, 10);
    const quantidade = parseInt(it.quantidade, 10);
    if (!(id > 0) || !(quantidade > 0)) continue;
    const tamanho = it.tamanho ? String(it.tamanho).trim().slice(0, 4).toUpperCase() : '';
    const chave = `${id}|${tamanho}`;
    const atual = itens.get(chave);
    itens.set(chave, { id, tamanho, quantidade: Math.min(20, (atual ? atual.quantidade : 0) + quantidade) });
  }
  return [...itens.values()];
}

// Substitui o carrinho salvo pelos itens informados (apenas produtos ativos), numa transação.
// A linha do cliente é travada primeiro: duas gravações da mesma conta acontecem uma depois da outra,
// sem deadlock entre o DELETE e o INSERT.
async function gravarUmaVez(usuarioId, itens) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('SELECT id FROM usuarios WHERE id = ? FOR UPDATE', [usuarioId]);
    await conn.query('DELETE FROM carrinhos WHERE usuario_id = ?', [usuarioId]);
    const ids = [...new Set(itens.map(i => i.id))];
    const [ativos] = ids.length ? await conn.query('SELECT id FROM produtos WHERE id IN (?) AND ativo = 1', [ids]) : [[]];
    const validos = new Set(ativos.map(p => p.id));
    const linhas = itens.filter(i => validos.has(i.id)).map(i => [usuarioId, i.id, i.tamanho, i.quantidade]);
    if (linhas.length) await conn.query('INSERT INTO carrinhos (usuario_id, produto_id, tamanho, quantidade) VALUES ?', [linhas]);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

// Se o banco ainda acusar deadlock (transação desfeita por ele), tenta de novo até três vezes.
async function gravarCarrinho(usuarioId, itens) {
  for (let tentativa = 1; ; tentativa++) {
    try {
      return await gravarUmaVez(usuarioId, itens);
    } catch (err) {
      if (err.code !== 'ER_LOCK_DEADLOCK' || tentativa >= 3) throw err;
    }
  }
}

async function lerCarrinhoSalvo(usuarioId) {
  const [linhas] = await db.query('SELECT produto_id AS id, tamanho, quantidade FROM carrinhos WHERE usuario_id = ?', [usuarioId]);
  return linhas;
}

// PUT /api/carrinho { itens } -> guarda o carrinho atual do navegador na conta
router.put('/carrinho', exigirLogin, async (req, res) => {
  await gravarCarrinho(req.session.usuario.id, lerItens(req.body.itens));
  res.json({ mensagem: 'Carrinho salvo.' });
});

// POST /api/carrinho/mesclar { itens } -> junta o carrinho do navegador com o da conta.
// Para o mesmo produto e tamanho vale a maior quantidade, então repetir a mesclagem
// (a cada página aberta) não duplica itens. Devolve o carrinho já calculado com os dados atuais.
router.post('/carrinho/mesclar', exigirLogin, async (req, res) => {
  const usuarioId = req.session.usuario.id;
  const juntos = new Map();
  for (const it of [...(await lerCarrinhoSalvo(usuarioId)), ...lerItens(req.body.itens)]) {
    const chave = `${it.id}|${it.tamanho || ''}`;
    const atual = juntos.get(chave);
    juntos.set(chave, { id: it.id, tamanho: it.tamanho || '', quantidade: Math.max(atual ? atual.quantidade : 0, it.quantidade) });
  }
  const calculo = await calcularCarrinho(db, { ...lerEntrada(req), itens: [...juntos.values()] });
  // Grava a versão ajustada ao estoque atual (itens esgotados saem, quantidades são limitadas).
  await gravarCarrinho(usuarioId, calculo.itens.map(i => ({ id: i.id, tamanho: i.tamanho || '', quantidade: i.quantidade })));
  res.json(calculo);
});

module.exports = router;
