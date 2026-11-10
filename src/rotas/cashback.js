/*
 * Cashback do cliente logado: saldo, regra em vigor e extrato dos lançamentos.
 * O saldo é sempre calculado no servidor a partir do extrato.
 */
const express = require('express');
const db = require('../banco/conexao');
const { exigirLogin } = require('../middlewares/autenticacao');
const { carregarRegras } = require('../utils/regras');
const { saldoDoCliente, LIMITE_USO } = require('../utils/cashback');

const router = express.Router();
router.use(exigirLogin);

// GET /api/cashback -> { saldo, percentual, limiteUso, movimentos }
router.get('/', async (req, res) => {
  const usuarioId = req.session.usuario.id;
  const regras = await carregarRegras(db);
  const [movimentos] = await db.query(
    `SELECT id, pedido_id AS pedidoId, tipo, valor, criado_em AS data
       FROM cashback_movimentos WHERE usuario_id = ? ORDER BY criado_em DESC, id DESC LIMIT 50`, [usuarioId]
  );
  res.json({
    saldo: await saldoDoCliente(db, usuarioId),
    percentual: regras.cashback_percentual,
    limiteUso: LIMITE_USO,
    movimentos: movimentos.map(m => ({ ...m, valor: Number(m.valor) }))
  });
});

module.exports = router;
