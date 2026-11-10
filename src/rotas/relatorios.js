// Relatórios do painel: vendas no período, mais vendidos, categorias, formas de pagamento e cupons.
// Montado dentro das rotas do admin (que já exigem administrador). Pedidos cancelados ficam de fora
// das somas; a exportação de pedidos lista todos, com o status de cada um.
const express = require('express');
const db = require('../banco/conexao');
const { expirarPagamentos } = require('../utils/pagamentos');
const { enviarCsv } = require('../utils/csv');

const router = express.Router();

const DIA = 86400000;
const MAX_DIAS = 731;           // até dois anos por consulta
const MAX_DIAS_POR_DIA = 62;    // acima disso, as vendas são agrupadas por mês
const NOMES_PAGAMENTO = { pix: 'Pix', cartao: 'Cartão de crédito', boleto: 'Boleto' };
const NOMES_STATUS = { recebido: 'Recebido', em_separacao: 'Em separação', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado' };

const doisDigitos = n => String(n).padStart(2, '0');
const paraIso = d => `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}`;
const dataLocal = s => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };
const dataIsoValida = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && paraIso(dataLocal(s)) === s;

// Lê ?de=AAAA-MM-DD&ate=AAAA-MM-DD (padrão: últimos 30 dias, contando hoje).
function lerPeriodo(query) {
  const hoje = paraIso(new Date());
  const ate = dataIsoValida(String(query.ate || '')) ? String(query.ate) : hoje;
  const padraoDe = paraIso(new Date(dataLocal(ate).getTime() - 29 * DIA));
  const de = dataIsoValida(String(query.de || '')) ? String(query.de) : padraoDe;
  if (de > ate) return { erro: 'A data inicial deve ser anterior à data final.' };
  const dias = Math.round((dataLocal(ate) - dataLocal(de)) / DIA) + 1;
  if (dias > MAX_DIAS) return { erro: 'Escolha um período de até dois anos.' };
  return { de, ate, dias, agrupamento: dias > MAX_DIAS_POR_DIA ? 'mes' : 'dia' };
}

// Filtro comum: pedidos criados no período (o dia final entra inteiro) e não cancelados.
const NO_PERIODO = 'p.criado_em >= ? AND p.criado_em < ? + INTERVAL 1 DAY';
const VALIDOS = `${NO_PERIODO} AND p.status <> 'cancelado'`;

async function vendasPorPeriodo(periodo) {
  const formato = periodo.agrupamento === 'mes' ? '%Y-%m' : '%Y-%m-%d';
  const [linhas] = await db.query(
    `SELECT DATE_FORMAT(p.criado_em, ?) AS chave, COUNT(*) AS pedidos, SUM(p.total) AS total
       FROM pedidos p WHERE ${VALIDOS} GROUP BY chave ORDER BY chave`,
    [formato, periodo.de, periodo.ate]
  );
  const porChave = new Map(linhas.map(l => [l.chave, l]));
  // Preenche os dias (ou meses) sem venda com zero, para o gráfico e a planilha ficarem contínuos.
  const serie = [];
  const fim = dataLocal(periodo.ate);
  for (let d = dataLocal(periodo.de); d <= fim;) {
    const chave = periodo.agrupamento === 'mes' ? paraIso(d).slice(0, 7) : paraIso(d);
    const l = porChave.get(chave);
    serie.push({ chave, pedidos: l ? Number(l.pedidos) : 0, total: l ? Number(l.total) : 0 });
    d = periodo.agrupamento === 'mes' ? new Date(d.getFullYear(), d.getMonth() + 1, 1) : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  }
  return serie;
}

async function montarRelatorio(periodo) {
  const p = [periodo.de, periodo.ate];
  const [[resumo]] = await db.query(
    `SELECT COUNT(*) AS pedidos, COALESCE(SUM(p.total), 0) AS faturamento,
            COALESCE(SUM(p.desconto + p.desconto_promocoes + p.desconto_pagamento), 0) AS descontos,
            COALESCE(SUM(p.frete), 0) AS frete, COUNT(DISTINCT p.usuario_id) AS clientes
       FROM pedidos p WHERE ${VALIDOS}`, p);
  const [[itens]] = await db.query(
    `SELECT COALESCE(SUM(i.quantidade), 0) AS itens
       FROM itens_pedido i JOIN pedidos p ON p.id = i.pedido_id WHERE ${VALIDOS}`, p);
  const [[cancelados]] = await db.query(
    `SELECT COUNT(*) AS total FROM pedidos p WHERE ${NO_PERIODO} AND p.status = 'cancelado'`, p);

  const [maisVendidos] = await db.query(
    `SELECT i.produto_id AS id, pr.nome, pr.slug, pr.banda, c.nome AS categoria,
            SUM(i.quantidade) AS quantidade, SUM(i.quantidade * i.preco_unitario) AS receita
       FROM itens_pedido i
       JOIN pedidos p ON p.id = i.pedido_id
       JOIN produtos pr ON pr.id = i.produto_id
       JOIN categorias c ON c.id = pr.categoria_id
      WHERE ${VALIDOS}
      GROUP BY i.produto_id, pr.nome, pr.slug, pr.banda, c.nome
      ORDER BY quantidade DESC, receita DESC LIMIT 10`, p);
  const [categorias] = await db.query(
    `SELECT c.nome AS categoria, SUM(i.quantidade) AS quantidade, SUM(i.quantidade * i.preco_unitario) AS receita
       FROM itens_pedido i
       JOIN pedidos p ON p.id = i.pedido_id
       JOIN produtos pr ON pr.id = i.produto_id
       JOIN categorias c ON c.id = pr.categoria_id
      WHERE ${VALIDOS}
      GROUP BY c.id, c.nome ORDER BY receita DESC`, p);
  const [pagamentos] = await db.query(
    `SELECT p.forma_pagamento AS forma, COUNT(*) AS pedidos, SUM(p.total) AS total
       FROM pedidos p WHERE ${VALIDOS} GROUP BY p.forma_pagamento ORDER BY total DESC`, p);
  const [cupons] = await db.query(
    `SELECT cu.codigo, cu.tipo, COUNT(*) AS usos, SUM(u.desconto) AS desconto, SUM(p.total) AS vendas
       FROM cupons_uso u
       JOIN cupons cu ON cu.id = u.cupom_id
       JOIN pedidos p ON p.id = u.pedido_id
      WHERE ${VALIDOS}
      GROUP BY cu.id, cu.codigo, cu.tipo ORDER BY usos DESC, desconto DESC`, p);

  const pedidos = Number(resumo.pedidos);
  const faturamento = Number(resumo.faturamento);
  const n = v => Number(v) || 0;
  return {
    periodo,
    resumo: {
      pedidos,
      faturamento,
      ticketMedio: pedidos ? Math.round((faturamento / pedidos) * 100) / 100 : 0,
      itens: n(itens.itens),
      descontos: n(resumo.descontos),
      frete: n(resumo.frete),
      clientes: n(resumo.clientes),
      cancelados: n(cancelados.total)
    },
    vendas: await vendasPorPeriodo(periodo),
    maisVendidos: maisVendidos.map(l => ({ ...l, quantidade: n(l.quantidade), receita: n(l.receita) })),
    categorias: categorias.map(l => ({ ...l, quantidade: n(l.quantidade), receita: n(l.receita) })),
    pagamentos: pagamentos.map(l => ({ forma: l.forma, nome: NOMES_PAGAMENTO[l.forma] || l.forma, pedidos: n(l.pedidos), total: n(l.total) })),
    cupons: cupons.map(l => ({ ...l, usos: n(l.usos), desconto: n(l.desconto), vendas: n(l.vendas) }))
  };
}

// GET /api/admin/relatorios?de=&ate=
router.get('/relatorios', async (req, res) => {
  const periodo = lerPeriodo(req.query);
  if (periodo.erro) return res.status(400).json({ erro: periodo.erro });
  await expirarPagamentos(db);
  res.json(await montarRelatorio(periodo));
});

// GET /api/admin/relatorios/csv?tipo=vendas|produtos|categorias|pagamentos|cupons|pedidos&de=&ate=
const PLANILHAS = {
  async vendas(periodo) {
    const serie = await vendasPorPeriodo(periodo);
    const mes = periodo.agrupamento === 'mes';
    return [[mes ? 'Mês' : 'Data', 'Pedidos', 'Total (R$)'],
      serie.map(s => [s.chave.split('-').reverse().join('/'), s.pedidos, s.total])];
  },
  async produtos(periodo) {
    const { maisVendidos } = await montarRelatorio(periodo);
    return [['Posição', 'Produto', 'Banda', 'Categoria', 'Unidades', 'Receita dos itens (R$)'],
      maisVendidos.map((l, i) => [i + 1, l.nome, l.banda, l.categoria, l.quantidade, l.receita])];
  },
  async categorias(periodo) {
    const { categorias } = await montarRelatorio(periodo);
    return [['Categoria', 'Unidades', 'Receita dos itens (R$)'], categorias.map(l => [l.categoria, l.quantidade, l.receita])];
  },
  async pagamentos(periodo) {
    const { pagamentos } = await montarRelatorio(periodo);
    return [['Forma de pagamento', 'Pedidos', 'Total (R$)'], pagamentos.map(l => [l.nome, l.pedidos, l.total])];
  },
  async cupons(periodo) {
    const { cupons } = await montarRelatorio(periodo);
    return [['Cupom', 'Usos', 'Desconto concedido (R$)', 'Vendas com o cupom (R$)'], cupons.map(l => [l.codigo, l.usos, l.desconto, l.vendas])];
  },
  async pedidos(periodo) {
    const [linhas] = await db.query(
      `SELECT p.id, p.criado_em, p.nome_cliente, p.email, p.cidade, p.uf, p.forma_pagamento, p.situacao_pagamento, p.status,
              p.subtotal, p.desconto_promocoes + p.desconto + p.desconto_pagamento AS descontos, p.frete, p.juros, p.total, p.cupom,
              (SELECT SUM(i.quantidade) FROM itens_pedido i WHERE i.pedido_id = p.id) AS itens
         FROM pedidos p WHERE ${NO_PERIODO} ORDER BY p.id`, [periodo.de, periodo.ate]);
    const SITUACOES = { pendente: 'Aguardando pagamento', aprovado: 'Pago', expirado: 'Vencido', cancelado: 'Cancelado', estornado: 'Estornado' };
    return [['Pedido', 'Data', 'Cliente', 'E-mail', 'Cidade', 'UF', 'Pagamento', 'Situação do pagamento', 'Status', 'Itens',
      'Subtotal (R$)', 'Descontos (R$)', 'Frete (R$)', 'Juros (R$)', 'Total (R$)', 'Cupom'],
    linhas.map(l => [`#${String(l.id).padStart(4, '0')}`, l.criado_em, l.nome_cliente, l.email, l.cidade, l.uf,
      NOMES_PAGAMENTO[l.forma_pagamento], SITUACOES[l.situacao_pagamento], NOMES_STATUS[l.status], Number(l.itens) || 0,
      Number(l.subtotal), Number(l.descontos), Number(l.frete), Number(l.juros), Number(l.total), l.cupom || ''])];
  }
};

router.get('/relatorios/csv', async (req, res) => {
  const tipo = String(req.query.tipo || '');
  if (!Object.hasOwn(PLANILHAS, tipo)) return res.status(400).json({ erro: 'Tipo de relatório inválido.' });
  const periodo = lerPeriodo(req.query);
  if (periodo.erro) return res.status(400).json({ erro: periodo.erro });
  await expirarPagamentos(db);
  const [cabecalho, linhas] = await PLANILHAS[tipo](periodo);
  enviarCsv(res, `riff-store-${tipo}-${periodo.de}-a-${periodo.ate}.csv`, cabecalho, linhas);
});

module.exports = router;
