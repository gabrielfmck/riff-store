/*
 * Favoritos da conta. O visitante sem login guarda a lista no navegador; ao entrar,
 * ela é mesclada com a da conta. Todas as rotas usam o usuário da sessão.
 */
const express = require('express');
const db = require('../banco/conexao');
const { exigirLogin } = require('../middlewares/autenticacao');

const router = express.Router();
router.use(exigirLogin);

const LIMITE_FAVORITOS = 100;

async function idsFavoritos(usuarioId) {
  const [linhas] = await db.query('SELECT produto_id FROM favoritos WHERE usuario_id = ? ORDER BY criado_em DESC', [usuarioId]);
  return linhas.map(l => l.produto_id);
}

// GET /api/favoritos -> ids dos produtos favoritos (os mais recentes primeiro)
router.get('/', async (req, res) => {
  res.json(await idsFavoritos(req.session.usuario.id));
});

// POST /api/favoritos/mesclar { ids } -> junta a lista do navegador à da conta e devolve a lista completa
router.post('/mesclar', async (req, res) => {
  const usuarioId = req.session.usuario.id;
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(n => parseInt(n, 10)).filter(n => n > 0).slice(0, LIMITE_FAVORITOS);
  if (ids.length) {
    // INSERT ... SELECT só aceita produtos ativos; IGNORE mantém os que já estavam na lista.
    await db.query(
      'INSERT IGNORE INTO favoritos (usuario_id, produto_id) SELECT ?, id FROM produtos WHERE id IN (?) AND ativo = 1',
      [usuarioId, ids]
    );
  }
  res.json(await idsFavoritos(usuarioId));
});

router.post('/:produtoId', async (req, res) => {
  const usuarioId = req.session.usuario.id;
  const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM favoritos WHERE usuario_id = ?', [usuarioId]);
  if (total >= LIMITE_FAVORITOS) return res.status(400).json({ erro: `Você pode ter até ${LIMITE_FAVORITOS} favoritos.` });
  const [r] = await db.query(
    'INSERT IGNORE INTO favoritos (usuario_id, produto_id) SELECT ?, id FROM produtos WHERE id = ? AND ativo = 1',
    [usuarioId, parseInt(req.params.produtoId, 10) || 0]
  );
  const [[existe]] = await db.query('SELECT 1 AS ok FROM favoritos WHERE usuario_id = ? AND produto_id = ?', [usuarioId, req.params.produtoId]);
  if (!r.affectedRows && !existe) return res.status(404).json({ erro: 'Produto não encontrado.' });
  res.status(201).json({ mensagem: 'Adicionado aos favoritos.' });
});

router.delete('/:produtoId', async (req, res) => {
  await db.query('DELETE FROM favoritos WHERE usuario_id = ? AND produto_id = ?', [req.session.usuario.id, req.params.produtoId]);
  res.json({ mensagem: 'Removido dos favoritos.' });
});

module.exports = router;
