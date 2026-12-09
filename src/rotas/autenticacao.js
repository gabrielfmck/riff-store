/*
 * Rotas de autenticação recebem JSON e respondem JSON para as páginas.
 * Senhas são comparadas por bcrypt; a sessão recebe apenas dados de identificação.
 * A recuperação exibe um link simulado, sem enviar e-mail ou revelar o hash.
 */
// Cadastro, login, logout, dados da conta e recuperação de senha.
const express = require('express');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../banco/conexao');
const { texto, emailValido, telefoneValido } = require('../utils/validacao');
const { exigirLogin, contaDaSessao } = require('../middlewares/autenticacao');
const { cpfValido, formatarCpf } = require('../utils/pagamentos');
const { limiteLogin, limiteCadastro, limiteRecuperacao } = require('../middlewares/limites');

const router = express.Router();

// O banco guarda só o hash SHA-256 do token de recuperação: quem ler a tabela não consegue usar o link.
const hashToken = token => crypto.createHash('sha256').update(token).digest('hex');

// Dados do usuário guardados na sessão (nunca a senha)
function dadosSessao(u) {
  return { id: u.id, nome: u.nome, email: u.email, telefone: u.telefone, cpf: u.cpf || null, perfil: u.perfil };
}

// Cria uma nova sessão (evita fixação de sessão) e guarda o usuário nela
function iniciarSessao(req, usuario) {
  // A Promise permite aguardar regenerate e save antes de responder ao login ou cadastro.
  return new Promise((resolve, reject) => {
    req.session.regenerate(err => {
      if (err) return reject(err);
      req.session.usuario = dadosSessao(usuario);
      req.session.save(e => (e ? reject(e) : resolve()));
    });
  });
}

// GET /api/auth/me -> usuário logado (ou null)
// Também confere a conta no banco: um cliente bloqueado deixa de aparecer como logado.
router.get('/me', async (req, res) => {
  res.json({ usuario: await contaDaSessao(req) });
});

// POST /api/auth/cadastro
router.post('/cadastro', limiteCadastro, async (req, res) => {
  const nome = texto(req.body.nome, 120);
  const email = texto(req.body.email, 160).toLowerCase();
  const telefone = texto(req.body.telefone, 20);
  const senha = String(req.body.senha || '');

  const erros = {};
  if (nome.length < 3) erros.nome = 'Informe seu nome completo.';
  if (!emailValido(email)) erros.email = 'Informe um e-mail válido.';
  if (telefone && !telefoneValido(telefone)) erros.telefone = 'Informe um telefone com DDD.';
  if (senha.length < 6) erros.senha = 'A senha deve ter pelo menos 6 caracteres.';
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });

  // A mensagem por campo permite que o formulário destaque o e-mail já cadastrado.
  const [[existe]] = await db.query('SELECT id FROM usuarios WHERE email = ?', [email]);
  if (existe) return res.status(409).json({ erro: 'Este e-mail já está cadastrado.', campos: { email: 'E-mail já cadastrado.' } });

  // Hash é uma transformação de mão única; a senha original não é gravada no banco.
  const hash = await bcrypt.hash(senha, 10);
  const [r] = await db.query(
    'INSERT INTO usuarios (nome, email, senha_hash, telefone) VALUES (?, ?, ?, ?)',
    [nome, email, hash, telefone || null]
  );
  const usuario = { id: r.insertId, nome, email, telefone: telefone || null, perfil: 'cliente' };
  await iniciarSessao(req, usuario);
  res.status(201).json({ mensagem: 'Conta criada com sucesso!', usuario: dadosSessao(usuario) });
});

// POST /api/auth/login
router.post('/login', limiteLogin, async (req, res) => {
  const email = texto(req.body.email, 160).toLowerCase();
  const senha = String(req.body.senha || '');
  if (!email || !senha) return res.status(400).json({ erro: 'Informe e-mail e senha.' });

  const [[usuario]] = await db.query('SELECT * FROM usuarios WHERE email = ?', [email]);
  // compare confere a senha informada com o hash, sem descriptografá-lo.
  const senhaOk = usuario && await bcrypt.compare(senha, usuario.senha_hash);
  if (!senhaOk) return res.status(401).json({ erro: 'E-mail ou senha incorretos.' });
  if (usuario.bloqueado) return res.status(403).json({ erro: 'Esta conta está bloqueada. Fale com a loja pelo formulário de contato.' });

  await iniciarSessao(req, usuario);
  res.json({ mensagem: `Bem-vindo de volta, ${usuario.nome.split(' ')[0]}!`, usuario: dadosSessao(usuario) });
});

// DELETE /api/auth/conta { senha } -> o cliente exclui a própria conta.
// - Pedido em andamento (não entregue nem cancelado): recusa, o cliente ainda precisa acompanhá-lo.
// - Sem pedidos: a conta é apagada de vez.
// - Com pedidos concluídos: a linha do usuário fica (os pedidos apontam para ela), mas os dados pessoais
//   são apagados e o e-mail é liberado. Os pedidos guardam a própria cópia de nome e endereço,
//   que a loja precisa manter para a nota fiscal e as trocas.
// Nos dois casos saem endereços, carrinho, favoritos, avaliações, avisos, newsletter e mensagens.
router.delete('/conta', exigirLogin, async (req, res) => {
  const id = req.session.usuario.id;
  const [[u]] = await db.query('SELECT email, senha_hash, perfil FROM usuarios WHERE id = ?', [id]);
  if (!(await bcrypt.compare(String(req.body.senha || ''), u.senha_hash))) {
    return res.status(400).json({ erro: 'Senha incorreta.', campos: { senha: 'Senha incorreta.' } });
  }
  if (u.perfil === 'admin') return res.status(400).json({ erro: 'Contas de administrador não podem ser excluídas por aqui.' });
  const [[p]] = await db.query(
    `SELECT COUNT(*) AS total, SUM(status NOT IN ('entregue', 'cancelado')) AS andamento FROM pedidos WHERE usuario_id = ?`, [id]
  );
  if (Number(p.andamento) > 0) {
    return res.status(409).json({ erro: 'Você tem pedidos em andamento. A conta pode ser excluída depois que eles forem entregues ou cancelados.' });
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    for (const tabela of ['avaliacoes', 'enderecos', 'carrinhos', 'favoritos', 'avise_me']) {
      await conn.query(`DELETE FROM ${tabela} WHERE usuario_id = ?`, [id]);
    }
    await conn.query('DELETE FROM newsletter WHERE email = ?', [u.email]);
    await conn.query('DELETE FROM mensagens WHERE email = ?', [u.email]);
    if (Number(p.total) === 0) {
      await conn.query('DELETE FROM usuarios WHERE id = ?', [id]);
    } else {
      // E-mail fictício e senha aleatória: ninguém entra mais nessa conta, e o e-mail real fica livre.
      await conn.query(
        `UPDATE usuarios SET nome = 'Conta excluída', email = ?, senha_hash = ?, telefone = NULL, cpf = NULL,
                bloqueado = 1, token_recuperacao = NULL, token_expira = NULL WHERE id = ?`,
        [`excluida-${id}@riffstore.invalid`, await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10), id]
      );
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  req.session.destroy(() => {
    res.clearCookie('riff.sid');
    res.json({ mensagem: 'Sua conta foi excluída. Sentiremos sua falta!' });
  });
});

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('riff.sid');
    res.json({ mensagem: 'Você saiu da sua conta.' });
  });
});

// PUT /api/auth/conta -> atualiza nome, telefone e (opcionalmente) a senha
router.put('/conta', exigirLogin, async (req, res) => {
  const nome = texto(req.body.nome, 120);
  const telefone = texto(req.body.telefone, 20);
  const senhaAtual = String(req.body.senhaAtual || '');
  const novaSenha = String(req.body.novaSenha || '');
  const cpf = texto(req.body.cpf, 14);

  const erros = {};
  if (nome.length < 3) erros.nome = 'Informe seu nome completo.';
  if (cpf && !cpfValido(cpf)) erros.cpf = 'Informe um CPF válido.';
  if (telefone && !telefoneValido(telefone)) erros.telefone = 'Informe um telefone com DDD.';
  if (novaSenha && novaSenha.length < 6) erros.novaSenha = 'A nova senha deve ter pelo menos 6 caracteres.';
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });

  const id = req.session.usuario.id;
  if (novaSenha) {
    const [[u]] = await db.query('SELECT senha_hash FROM usuarios WHERE id = ?', [id]);
    if (!(await bcrypt.compare(senhaAtual, u.senha_hash))) {
      return res.status(400).json({ erro: 'A senha atual está incorreta.', campos: { senhaAtual: 'Senha atual incorreta.' } });
    }
    await db.query('UPDATE usuarios SET senha_hash = ? WHERE id = ?', [await bcrypt.hash(novaSenha, 10), id]);
  }
  await db.query('UPDATE usuarios SET nome = ?, telefone = ?, cpf = ? WHERE id = ?', [nome, telefone || null, cpf ? formatarCpf(cpf) : null, id]);
  req.session.usuario.nome = nome;
  req.session.usuario.telefone = telefone || null;
  req.session.usuario.cpf = cpf ? formatarCpf(cpf) : null;
  res.json({ mensagem: 'Dados atualizados com sucesso!', usuario: req.session.usuario });
});

// PUT /api/auth/senha -> troca a senha (separada dos dados pessoais)
router.put('/senha', exigirLogin, async (req, res) => {
  const senhaAtual = String(req.body.senhaAtual || '');
  const novaSenha = String(req.body.novaSenha || '');
  const erros = {};
  if (!senhaAtual) erros.senhaAtual = 'Informe a senha atual.';
  if (novaSenha.length < 6) erros.novaSenha = 'A nova senha deve ter pelo menos 6 caracteres.';
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });
  const [[u]] = await db.query('SELECT senha_hash FROM usuarios WHERE id = ?', [req.session.usuario.id]);
  if (!(await bcrypt.compare(senhaAtual, u.senha_hash))) {
    return res.status(400).json({ erro: 'A senha atual está incorreta.', campos: { senhaAtual: 'Senha atual incorreta.' } });
  }
  await db.query('UPDATE usuarios SET senha_hash = ? WHERE id = ?', [await bcrypt.hash(novaSenha, 10), req.session.usuario.id]);
  res.json({ mensagem: 'Senha alterada com sucesso!' });
});

// POST /api/auth/recuperar -> gera um link de redefinição válido por 1 hora.
// Como a loja é fictícia, nenhum e-mail é enviado: o link é devolvido na resposta
// para simular a mensagem que o cliente receberia.
// O token aleatório expira em uma hora e é apagado depois de uma redefinição bem-sucedida.
router.post('/recuperar', limiteRecuperacao, async (req, res) => {
  const email = texto(req.body.email, 160).toLowerCase();
  if (!emailValido(email)) return res.status(400).json({ erro: 'Informe um e-mail válido.' });

  const resposta = { mensagem: 'Se o e-mail estiver cadastrado, você receberá um link para criar uma nova senha.' };
  const [[usuario]] = await db.query('SELECT id FROM usuarios WHERE email = ?', [email]);
  if (usuario) {
    const token = crypto.randomBytes(32).toString('hex');
    await db.query(
      'UPDATE usuarios SET token_recuperacao = ?, token_expira = NOW() + INTERVAL 1 HOUR WHERE id = ?',
      [hashToken(token), usuario.id]
    );
    resposta.linkSimulado = `/recuperar-senha.html?token=${token}`;
  }
  res.json(resposta);
});

// POST /api/auth/redefinir -> troca a senha usando o token recebido
router.post('/redefinir', limiteRecuperacao, async (req, res) => {
  const token = texto(req.body.token, 64);
  const senha = String(req.body.senha || '');
  if (senha.length < 6) return res.status(400).json({ erro: 'A senha deve ter pelo menos 6 caracteres.' });

  const [[usuario]] = await db.query(
    'SELECT id FROM usuarios WHERE token_recuperacao = ? AND token_expira > NOW()', [hashToken(token)]
  );
  if (!token || !usuario) return res.status(400).json({ erro: 'Link inválido ou expirado. Peça um novo link.' });

  await db.query(
    'UPDATE usuarios SET senha_hash = ?, token_recuperacao = NULL, token_expira = NULL WHERE id = ?',
    [await bcrypt.hash(senha, 10), usuario.id]
  );
  res.json({ mensagem: 'Senha alterada! Agora é só entrar com a nova senha.' });
});

module.exports = router;
