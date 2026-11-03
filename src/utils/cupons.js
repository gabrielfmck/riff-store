/*
 * Cupons cadastrados na tabela cupons e conferidos sempre no servidor.
 * Tipos: percentual (sobre os produtos), valor fixo (em reais) e frete grátis.
 * Regras opcionais: pedido mínimo, categoria, período, limite total, limite por cliente
 * e exigência de inscrição na newsletter (caso do ROCK10). Cada uso fica em cupons_uso.
 */
class ErroCupom extends Error {}

const moeda = v => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);
const data = d => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(d));
const centavos = v => Math.round(v * 100) / 100;

// Texto curto que o cliente vê ao aplicar o cupom.
function descreverCupom(c) {
  const naCategoria = c.categoria_nome ? ` em ${c.categoria_nome}` : '';
  if (c.tipo === 'percentual') return `${Number(c.valor)}% de desconto${naCategoria}`;
  if (c.tipo === 'valor') return `${moeda(Number(c.valor))} de desconto${naCategoria}`;
  return 'Frete grátis';
}

// Soma dos itens que o cupom alcança (todos, ou só os da categoria do cupom), já sem os
// descontos de kits e progressivo (campo "liquido"; sem ele, vale o total do item).
function baseDoCupom(c, itens) {
  return centavos(itens.filter(i => !c.categoria_id || i.categoriaId === c.categoria_id)
    .reduce((s, i) => s + (i.liquido !== undefined ? i.liquido : i.total), 0));
}

/*
 * Confere o cupom e devolve seus dados, ou lança ErroCupom com a mensagem para o cliente.
 * contexto: { emails, usuarioId, subtotal, itens, travar }
 * travar: no pedido, a linha do cupom fica bloqueada até o fim da transação; assim, dois pedidos
 * simultâneos não ultrapassam o limite de usos.
 */
async function verificarCupom(conn, codigoInformado, contexto) {
  const codigo = String(codigoInformado || '').trim().toUpperCase().slice(0, 20);
  if (!codigo) throw new ErroCupom('Digite o código do cupom.');

  const [[c]] = await conn.query(`SELECT * FROM cupons WHERE codigo = ?${contexto.travar ? ' FOR UPDATE' : ''}`, [codigo]);
  if (!c) throw new ErroCupom(`O cupom ${codigo} não existe. Confira se digitou corretamente.`);
  if (!c.ativo) throw new ErroCupom(`O cupom ${codigo} não está mais disponível.`);
  const agora = new Date();
  if (c.inicio && new Date(c.inicio) > agora) throw new ErroCupom(`O cupom ${codigo} vale a partir de ${data(c.inicio)}.`);
  if (c.fim && new Date(c.fim) < agora) throw new ErroCupom(`O cupom ${codigo} expirou em ${data(c.fim)}.`);

  if (c.categoria_id) {
    const [[cat]] = await conn.query('SELECT nome FROM categorias WHERE id = ?', [c.categoria_id]);
    c.categoria_nome = cat ? cat.nome : null;
  }
  const minimo = Number(c.pedido_minimo) || 0;
  if (minimo > 0 && contexto.subtotal < minimo) {
    throw new ErroCupom(`O cupom ${codigo} vale para compras a partir de ${moeda(minimo)}. Faltam ${moeda(centavos(minimo - contexto.subtotal))} em produtos.`);
  }
  if (c.categoria_id && baseDoCupom(c, contexto.itens || []) <= 0) {
    throw new ErroCupom(`O cupom ${codigo} vale só para produtos da categoria ${c.categoria_nome}.`);
  }

  if (c.limite_total) {
    const [[uso]] = await conn.query('SELECT COUNT(*) AS total FROM cupons_uso WHERE cupom_id = ?', [c.id]);
    if (uso.total >= c.limite_total) throw new ErroCupom(`O cupom ${codigo} já atingiu o limite de usos.`);
  }

  // A conta e o checkout podem fornecer o mesmo e-mail; Set elimina a repetição antes da consulta.
  const emails = [...new Set((contexto.emails || []).filter(Boolean).map(e => String(e).trim().toLowerCase()))];
  if (c.exige_newsletter) {
    const [linhas] = emails.length
      ? await conn.query('SELECT email FROM newsletter WHERE email IN (?)', [emails])
      : [[]];
    if (!linhas.length) throw new ErroCupom(`Cadastre seu e-mail na newsletter (no rodapé do site) para liberar o cupom ${codigo}.`);
  }
  // O histórico de usos registra cada pedido: limpar o carrinho não libera outro desconto.
  if (c.limite_cliente && (contexto.usuarioId || emails.length)) {
    const [[uso]] = await conn.query(
      `SELECT COUNT(*) AS total FROM cupons_uso
        WHERE cupom_id = ? AND (usuario_id = ? ${emails.length ? 'OR email IN (?)' : ''})`,
      emails.length ? [c.id, contexto.usuarioId || 0, emails] : [c.id, contexto.usuarioId || 0]
    );
    if (uso.total >= c.limite_cliente) {
      throw new ErroCupom(c.limite_cliente === 1
        ? `Você já usou o cupom ${codigo} em outra compra.`
        : `Você já usou o cupom ${codigo} ${c.limite_cliente} vezes, o máximo permitido.`);
    }
  }

  return { id: c.id, codigo: c.codigo, tipo: c.tipo, valor: Number(c.valor), categoria_id: c.categoria_id, descricao: descreverCupom(c) };
}

// Desconto sobre os produtos. O cupom de frete grátis é aplicado no cálculo do frete.
function calcularDescontoCupom(c, itens) {
  const base = baseDoCupom(c, itens);
  if (c.tipo === 'percentual') return Math.round(base * c.valor) / 100;
  if (c.tipo === 'valor') return centavos(Math.min(c.valor, base));
  return 0;
}

module.exports = { verificarCupom, calcularDescontoCupom, descreverCupom, ErroCupom };
