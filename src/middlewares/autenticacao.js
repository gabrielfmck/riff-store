/* Controle de acesso compartilhado pelas rotas do servidor.
 * Middleware é uma função executada antes da ação da rota.
 * A sessão identifica o usuário; 401 indica ausência de login e 403 falta de permissão.
 * next() permite continuar somente depois da verificação exigida.
 */
// Middlewares de controle de acesso baseados na sessão.
const db = require('../banco/conexao');

// Confere no banco se a conta da sessão ainda existe, não foi bloqueada e qual é o perfil atual.
// Sem essa conferência, um cliente bloqueado pelo painel (ou um administrador rebaixado)
// continuaria usando a sessão antiga por até 8 horas, o tempo de vida do cookie.
async function contaDaSessao(req) {
  if (!req.session.usuario) return null;
  const [[conta]] = await db.query('SELECT nome, email, telefone, cpf, perfil, bloqueado FROM usuarios WHERE id = ?', [req.session.usuario.id]);
  if (!conta || conta.bloqueado) {
    // Conta removida ou bloqueada: a sessão deixa de valer.
    delete req.session.usuario;
    return null;
  }
  // Os dados vêm sempre do banco: uma edição feita pelo painel vale já na próxima requisição do cliente.
  Object.assign(req.session.usuario, {
    nome: conta.nome, email: conta.email, telefone: conta.telefone, cpf: conta.cpf || null, perfil: conta.perfil
  });
  return req.session.usuario;
}

// Exige um usuário logado (cliente ou administrador).
async function exigirLogin(req, res, next) {
  // A identidade vem da sessão criada pelo servidor, e não de um ID enviado no corpo da requisição.
  if (!(await contaDaSessao(req))) {
    return res.status(401).json({ erro: 'Faça login para continuar.' });
  }
  next();
}

// Exige um usuário com perfil de administrador.
async function exigirAdmin(req, res, next) {
  // return encerra a resposta de erro; somente o perfil autorizado chega ao next().
  const usuario = await contaDaSessao(req);
  if (!usuario) {
    return res.status(401).json({ erro: 'Faça login para continuar.' });
  }
  if (usuario.perfil !== 'admin') {
    return res.status(403).json({ erro: 'Acesso restrito a administradores.' });
  }
  next();
}

module.exports = { exigirLogin, exigirAdmin, contaDaSessao };
