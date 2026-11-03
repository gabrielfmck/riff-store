/*
 * Endereços de entrega salvos na conta do cliente, com um endereço padrão.
 * Todas as rotas usam o usuário da sessão: um cliente nunca lê nem altera endereços de outro.
 */
const express = require('express');
const db = require('../banco/conexao');
const { texto, validarEndereco } = require('../utils/validacao');
const { exigirLogin } = require('../middlewares/autenticacao');

const router = express.Router();
router.use(exigirLogin);

const LIMITE_ENDERECOS = 10;

// Campos do formulário de endereço (apelido e destinatário são opcionais).
function lerEndereco(body) {
  const { dados, erros } = validarEndereco(body);
  return {
    erros,
    e: {
      apelido: texto(body.apelido, 40) || null,
      destinatario: texto(body.destinatario, 120) || null,
      ...dados,
      complemento: dados.complemento || null
    }
  };
}

// Deixa apenas um endereço padrão por cliente.
async function marcarPadrao(conn, usuarioId, enderecoId) {
  await conn.query('UPDATE enderecos SET padrao = (id = ?) WHERE usuario_id = ?', [enderecoId, usuarioId]);
}

// Usado pelo pedido (na mesma transação): grava o endereço se ele ainda não existir.
// O primeiro endereço do cliente vira o padrão automaticamente.
async function salvarEnderecoDoPedido(conn, usuarioId, dados, padrao) {
  const [[existente]] = await conn.query(
    'SELECT id FROM enderecos WHERE usuario_id = ? AND cep = ? AND endereco = ? AND numero = ? AND (complemento <=> ?)',
    [usuarioId, dados.cep, dados.endereco, dados.numero, dados.complemento || null]
  );
  const [[{ total }]] = await conn.query('SELECT COUNT(*) AS total FROM enderecos WHERE usuario_id = ?', [usuarioId]);
  let id = existente && existente.id;
  if (!id) {
    if (total >= LIMITE_ENDERECOS) return null;
    const [r] = await conn.query(
      `INSERT INTO enderecos (usuario_id, destinatario, cep, endereco, numero, complemento, bairro, cidade, uf)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [usuarioId, dados.nome, dados.cep, dados.endereco, dados.numero, dados.complemento || null, dados.bairro, dados.cidade, dados.uf]
    );
    id = r.insertId;
  }
  if (padrao || total === 0) await marcarPadrao(conn, usuarioId, id);
  return id;
}

// GET /api/enderecos -> endereços do cliente, o padrão primeiro
router.get('/', async (req, res) => {
  const [linhas] = await db.query(
    'SELECT * FROM enderecos WHERE usuario_id = ? ORDER BY padrao DESC, criado_em DESC', [req.session.usuario.id]
  );
  res.json(linhas.map(({ usuario_id, ...e }) => ({ ...e, padrao: !!e.padrao })));
});

router.post('/', async (req, res) => {
  const { e, erros } = lerEndereco(req.body);
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  const usuarioId = req.session.usuario.id;
  const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM enderecos WHERE usuario_id = ?', [usuarioId]);
  if (total >= LIMITE_ENDERECOS) return res.status(400).json({ erro: `Você pode guardar até ${LIMITE_ENDERECOS} endereços.` });
  const [r] = await db.query('INSERT INTO enderecos SET ?', [{ ...e, usuario_id: usuarioId }]);
  if (req.body.padrao || total === 0) await marcarPadrao(db, usuarioId, r.insertId);
  res.status(201).json({ mensagem: 'Endereço salvo!', id: r.insertId });
});

router.put('/:id', async (req, res) => {
  const { e, erros } = lerEndereco(req.body);
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  const [r] = await db.query('UPDATE enderecos SET ? WHERE id = ? AND usuario_id = ?', [e, req.params.id, req.session.usuario.id]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Endereço não encontrado.' });
  if (req.body.padrao) await marcarPadrao(db, req.session.usuario.id, Number(req.params.id));
  res.json({ mensagem: 'Endereço atualizado!' });
});

router.patch('/:id/padrao', async (req, res) => {
  const [[e]] = await db.query('SELECT id FROM enderecos WHERE id = ? AND usuario_id = ?', [req.params.id, req.session.usuario.id]);
  if (!e) return res.status(404).json({ erro: 'Endereço não encontrado.' });
  await marcarPadrao(db, req.session.usuario.id, e.id);
  res.json({ mensagem: 'Endereço padrão atualizado.' });
});

// Ao excluir o padrão, o endereço mais recente passa a ser o padrão.
router.delete('/:id', async (req, res) => {
  const usuarioId = req.session.usuario.id;
  const [r] = await db.query('DELETE FROM enderecos WHERE id = ? AND usuario_id = ?', [req.params.id, usuarioId]);
  if (!r.affectedRows) return res.status(404).json({ erro: 'Endereço não encontrado.' });
  const [[padrao]] = await db.query('SELECT id FROM enderecos WHERE usuario_id = ? AND padrao = 1', [usuarioId]);
  if (!padrao) {
    const [[maisRecente]] = await db.query('SELECT id FROM enderecos WHERE usuario_id = ? ORDER BY criado_em DESC LIMIT 1', [usuarioId]);
    if (maisRecente) await marcarPadrao(db, usuarioId, maisRecente.id);
  }
  res.json({ mensagem: 'Endereço excluído.' });
});

module.exports = router;
module.exports.salvarEnderecoDoPedido = salvarEnderecoDoPedido;
