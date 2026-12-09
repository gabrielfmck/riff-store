/*
 * Registro de alterações do painel administrativo (aba "Histórico").
 * Um middleware só, instalado no roteador /api/admin, anota toda alteração que deu certo
 * (POST, PUT, PATCH e DELETE com resposta 2xx): quem fez, a ação, o tipo de registro, o item e a
 * mensagem devolvida pela rota. Assim nenhuma rota precisa se lembrar de registrar, e uma rota nova
 * já entra no histórico.
 *
 * O corpo da requisição nunca é gravado (pode conter senhas); o item é identificado pelo nome lido
 * no banco. A gravação acontece depois que a resposta saiu: uma falha aqui não afeta o painel.
 */
const db = require('../banco/conexao');

// Tipo de registro -> nome exibido e coluna que identifica o item.
// As tabelas e colunas vêm só daqui (nunca da requisição), por isso podem entrar no SQL.
const RECURSOS = {
  produtos: { nome: 'Produto', tabela: 'produtos', coluna: 'nome' },
  categorias: { nome: 'Categoria', tabela: 'categorias', coluna: 'nome' },
  cupons: { nome: 'Cupom', tabela: 'cupons', coluna: 'codigo' },
  campanhas: { nome: 'Campanha', tabela: 'campanhas', coluna: 'nome' },
  'regras-progressivas': { nome: 'Regra progressiva', tabela: 'regras_progressivas', coluna: 'nome' },
  kits: { nome: 'Kit', tabela: 'kits', coluna: 'nome' },
  banners: { nome: 'Banner', tabela: 'banners', coluna: 'titulo' },
  anuncios: { nome: 'Anúncio', tabela: 'anuncios', coluna: 'texto' },
  pedidos: { nome: 'Pedido' },
  usuarios: { nome: 'Usuário', tabela: 'usuarios', coluna: 'email' },
  avaliacoes: { nome: 'Avaliação', tabela: 'avaliacoes', coluna: 'comentario' },
  mensagens: { nome: 'Mensagem', tabela: 'mensagens', coluna: 'nome' },
  'avise-me': { nome: 'Avise-me', tabela: 'avise_me', coluna: 'email' },
  newsletter: { nome: 'Newsletter' },
  configuracoes: { nome: 'Configurações' },
  imagens: { nome: 'Imagem' },
  lote: { nome: 'Ações em lote' }
};

// Nomes das ações em lote, para o histórico ficar legível ("Excluir 3 mensagens").
const ACOES_LOTE = {
  ativar: 'ativou', desativar: 'desativou', excluir: 'excluiu', mostrar: 'mostrou', ocultar: 'ocultou',
  lida: 'marcou como lidas', nao_lida: 'marcou como não lidas'
};

// Lê o nome do item no banco (ex.: o nome do produto), cortado para caber na coluna.
async function rotuloDoItem(recurso, id) {
  const r = Object.hasOwn(RECURSOS, recurso) ? RECURSOS[recurso] : null;
  if (recurso === 'pedidos') return `#${String(id).padStart(4, '0')}`;
  if (recurso === 'newsletter') return decodeURIComponent(String(id));
  if (!r || !r.tabela || !/^\d+$/.test(String(id))) return null;
  const [[linha]] = await db.query(`SELECT ${r.coluna} AS rotulo FROM ${r.tabela} WHERE id = ?`, [id]);
  return linha && linha.rotulo ? String(linha.rotulo).replace(/\*\*/g, '').slice(0, 160) : null;
}

// Descreve a ação a partir do método e do caminho (ex.: POST /pedidos/47/cancelar -> "cancelou").
function descreverAcao(metodo, recurso, id, sub) {
  if (recurso === 'lote') return 'ação em lote';
  if (sub === 'duplicar') return 'duplicou';
  if (sub === 'cancelar') return 'cancelou';
  if (sub === 'resposta') return 'respondeu';
  if (sub === 'entrega') return 'corrigiu a entrega';
  if (sub === 'variacoes') return 'alterou o estoque';
  if (id === 'ordem') return 'reordenou';
  if (recurso === 'imagens') return 'enviou';
  return { POST: 'criou', PUT: 'editou', PATCH: 'alterou', DELETE: 'excluiu' }[metodo] || metodo;
}

function registrarAlteracoes(req, res, next) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
  const [recurso = '', id = null, sub = null] = req.path.split('/').filter(Boolean);
  const usuario = req.session.usuario || {};

  // Guarda o corpo da resposta (mensagem e id criado) sem alterá-lo.
  let resposta = {};
  const json = res.json.bind(res);
  res.json = corpo => { resposta = corpo || {}; return json(corpo); };

  // Na exclusão o item some do banco: o nome é lido antes de a rota rodar.
  const antes = req.method === 'DELETE' && id ? rotuloDoItem(recurso, id).catch(() => null) : Promise.resolve(null);

  res.on('finish', async () => {
    if (res.statusCode >= 400) return;
    try {
      const itemId = id && id !== 'ordem' ? String(id) : (resposta.id ? String(resposta.id) : null);
      let item = (await antes) || (itemId ? await rotuloDoItem(recurso, itemId) : null);
      let acao = descreverAcao(req.method, recurso, id, sub);
      let detalhe = resposta.mensagem || null;
      if (recurso === 'lote') {
        const qtd = Array.isArray(req.body.ids) ? req.body.ids.length : 0;
        acao = ACOES_LOTE[req.body.acao] || 'ação em lote';
        const tipo = Object.hasOwn(RECURSOS, req.body.recurso) ? RECURSOS[req.body.recurso].nome.toLowerCase() : 'item';
        item = `${qtd} ${tipo}(s)`;
      }
      if (recurso === 'imagens' && resposta.caminho) item = String(resposta.caminho).slice(0, 160);
      await db.query(
        `INSERT INTO registros (usuario_id, usuario_nome, acao, recurso, item_id, item, detalhe)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [usuario.id || null, String(usuario.nome || 'Desconhecido').slice(0, 120), acao.slice(0, 40),
          (recurso === 'lote' ? String(req.body.recurso || 'lote') : recurso).slice(0, 30),
          itemId ? itemId.slice(0, 160) : null, item, detalhe ? String(detalhe).slice(0, 255) : null]
      );
    } catch (err) {
      console.error('Não foi possível gravar o histórico:', err.message);
    }
  });
  next();
}

module.exports = { registrarAlteracoes, descreverAcao, RECURSOS };
