/*
 * Operações institucionais da loja: contato, newsletter, cupom e configurações.
 * As validações do servidor complementam as mensagens exibidas pelo navegador.
 * Consultas parametrizadas separam os valores recebidos da instrução SQL.
 */
// Rotas públicas institucionais: contato, newsletter, cupons e configurações da loja.
const express = require('express');
const db = require('../banco/conexao');
const { texto, emailValido } = require('../utils/validacao');
const { calcularCarrinho } = require('../utils/precos');
const { limiteContato, limiteNewsletter, limiteCupom } = require('../middlewares/limites');
const { exigirLogin } = require('../middlewares/autenticacao');

const router = express.Router();

const ASSUNTOS = ['duvida', 'pedido', 'troca', 'sugestao', 'outro'];

// POST /api/mensagens -> salva a mensagem do "Fale Conosco"
router.post('/mensagens', limiteContato, async (req, res) => {
  const nome = texto(req.body.nome, 120);
  const email = texto(req.body.email, 160).toLowerCase();
  const assunto = texto(req.body.assunto, 40);
  const mensagem = texto(req.body.mensagem, 2000);

  const erros = {};
  if (nome.length < 3) erros.nome = 'Informe seu nome.';
  if (!emailValido(email)) erros.email = 'Informe um e-mail válido.';
  if (!ASSUNTOS.includes(assunto)) erros.assunto = 'Escolha um assunto.';
  if (mensagem.length < 10) erros.mensagem = 'A mensagem deve ter pelo menos 10 caracteres.';
  if (Object.keys(erros).length) return res.status(400).json({ erro: 'Verifique os campos destacados.', campos: erros });

  await db.query(
    'INSERT INTO mensagens (nome, email, assunto, mensagem) VALUES (?, ?, ?, ?)',
    [nome, email, assunto, mensagem]
  );
  res.status(201).json({ mensagem: 'Mensagem enviada! Responderemos em até 2 dias úteis.' });
});

// GET /api/mensagens/minhas -> mensagens enviadas com o e-mail da conta logada, com a resposta da loja.
// O e-mail vem da sessão, nunca da URL: cada cliente só vê as próprias mensagens.
router.get('/mensagens/minhas', exigirLogin, async (req, res) => {
  const [linhas] = await db.query(
    `SELECT id, assunto, mensagem, resposta, respondida_em, criado_em
       FROM mensagens WHERE email = ? ORDER BY criado_em DESC LIMIT 50`,
    [String(req.session.usuario.email).toLowerCase()]
  );
  res.json(linhas);
});

// POST /api/newsletter -> inscreve o e-mail (e libera o cupom ROCK10)
router.post('/newsletter', limiteNewsletter, async (req, res) => {
  const email = texto(req.body.email, 160).toLowerCase();
  if (!emailValido(email)) return res.status(400).json({ erro: 'Informe um e-mail válido.', campos: { email: 'Informe um e-mail válido.' } });
  // A chave do e-mail evita duplicatas; INSERT IGNORE mantém a inscrição mesmo se ela já existir.
  await db.query('INSERT IGNORE INTO newsletter (email) VALUES (?)', [email]);
  res.status(201).json({ mensagem: 'Inscrição confirmada! Use o cupom ROCK10 e ganhe 10% de desconto.', cupom: 'ROCK10' });
});

// POST /api/cupons/validar { codigo, itens, email } -> confere o cupom para os itens do carrinho.
// O desconto é calculado pelo mesmo motor de preços usado no pedido.
router.post('/cupons/validar', limiteCupom, async (req, res) => {
  const calculo = await calcularCarrinho(db, {
    itens: req.body.itens, cupom: texto(req.body.codigo, 20), email: texto(req.body.email, 160), usuario: req.session.usuario || null
  });
  if (!calculo.itens.length) return res.status(400).json({ erro: 'Adicione produtos ao carrinho para usar um cupom.' });
  if (!calculo.cupom) return res.status(400).json({ erro: calculo.cupomErro || 'Cupom inválido.' });
  res.json({ codigo: calculo.cupom.codigo, descricao: calculo.cupom.descricao, desconto: calculo.cupom.desconto });
});

// GET /api/anuncios -> textos ativos da barra do topo, dentro do período (quando houver)
router.get('/anuncios', async (req, res) => {
  const [linhas] = await db.query(
    `SELECT id, texto, link, icone FROM anuncios
      WHERE ativo = 1 AND (inicio IS NULL OR inicio <= NOW()) AND (fim IS NULL OR fim >= NOW())
      ORDER BY ordem, id LIMIT 8`
  );
  res.json(linhas);
});

// GET /api/banners -> slides do carrossel valendo agora. Banner ligado a uma campanha só aparece
// enquanto ela estiver valendo; a resposta traz o fim da campanha para a contagem regressiva.
router.get('/banners', async (req, res) => {
  const [linhas] = await db.query(
    `SELECT b.id, b.kicker, b.titulo, b.subtitulo, b.imagem, b.imagem_alt, b.imagem_lateral, b.cta_texto, b.cta_link, b.cta2_texto, b.cta2_link,
            b.decoracao, ca.slug AS campanha_slug, ca.fim AS campanha_fim, ca.percentual AS campanha_percentual
       FROM banners b
       LEFT JOIN campanhas ca ON ca.id = b.campanha_id
      WHERE b.ativo = 1 AND (b.inicio IS NULL OR b.inicio <= NOW()) AND (b.fim IS NULL OR b.fim > NOW())
        AND (b.campanha_id IS NULL OR (ca.ativo = 1 AND ca.inicio <= NOW() AND ca.fim > NOW()))
      ORDER BY b.ordem, b.id LIMIT 6`
  );
  res.json(linhas);
});

// GET /api/avaliacoes/destaques -> depoimentos reais: avaliações visíveis com nota 4 ou 5 e comentário
// mais completo, com o resumo (média e total) de todas as avaliações visíveis da loja.
router.get('/avaliacoes/destaques', async (req, res) => {
  const [[resumo]] = await db.query('SELECT AVG(nota) AS media, COUNT(*) AS total FROM avaliacoes WHERE visivel = 1');
  const [linhas] = await db.query(
    `SELECT a.nota, a.comentario, a.criado_em, u.nome, p.nome AS produto, p.slug,
            (SELECT CONCAT(pe.cidade, ' – ', pe.uf) FROM pedidos pe WHERE pe.usuario_id = a.usuario_id ORDER BY pe.criado_em DESC LIMIT 1) AS cidade
       FROM avaliacoes a
       JOIN usuarios u ON u.id = a.usuario_id
       JOIN produtos p ON p.id = a.produto_id AND p.ativo = 1
      WHERE a.visivel = 1 AND a.nota >= 4
      ORDER BY a.nota DESC, CHAR_LENGTH(a.comentario) DESC, a.criado_em DESC LIMIT 30`
  );
  res.json({
    media: resumo.total ? Number(resumo.media) : null,
    total: resumo.total,
    // Mostra só o primeiro nome e a inicial do sobrenome.
    // Uma avaliação por cliente, para os depoimentos mostrarem pessoas diferentes.
    avaliacoes: linhas.filter((a, i) => linhas.findIndex(o => o.nome === a.nome) === i).slice(0, 6).map(a => {
      const partes = a.nome.trim().split(/\s+/);
      return {
        nota: a.nota, comentario: a.comentario, data: a.criado_em, produto: a.produto, slug: a.slug, cidade: a.cidade,
        autor: partes.length > 1 ? `${partes[0]} ${partes[partes.length - 1][0]}.` : partes[0]
      };
    })
  });
});

// GET /api/configuracoes -> contato e redes sociais exibidos no site
router.get('/configuracoes', async (req, res) => {
  const [linhas] = await db.query('SELECT chave, valor FROM configuracoes');
  // Transforma pares chave/valor em um objeto que cabeçalho, rodapé e contato conseguem consultar.
  res.json(Object.fromEntries(linhas.map(l => [l.chave, l.valor])));
});

module.exports = router;
