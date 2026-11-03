/*
 * Histórico do pedido: cada mudança de status fica registrada com data e hora (tabela
 * pedidos_historico), para a linha do tempo da conta e do rastreio. O código de rastreio é
 * simulado: gerado quando o pedido é enviado, sem consulta a nenhuma transportadora.
 */
const STATUS = ['recebido', 'em_separacao', 'enviado', 'entregue', 'cancelado'];

async function registrarStatus(conn, pedidoId, status) {
  await conn.query('INSERT INTO pedidos_historico (pedido_id, status) VALUES (?, ?)', [pedidoId, status]);
}

// "RS" + 9 dígitos derivados do número do pedido + dígito verificador + "BR" (formato simulado).
function gerarCodigoRastreio(pedidoId) {
  const base = String((pedidoId * 7919 + 104729) % 100000000).padStart(8, '0');
  const pesos = [8, 6, 4, 2, 3, 5, 9, 7];
  const soma = [...base].reduce((s, d, i) => s + Number(d) * pesos[i], 0);
  const resto = soma % 11;
  const dv = resto === 0 ? 5 : resto === 1 ? 0 : 11 - resto;
  return `RS${base}${dv}BR`;
}

// Históricos de vários pedidos em uma consulta: Map pedido_id -> [{ status, data }].
async function carregarHistoricos(db, ids) {
  const mapa = new Map();
  if (!ids.length) return mapa;
  const [linhas] = await db.query(
    'SELECT pedido_id, status, criado_em FROM pedidos_historico WHERE pedido_id IN (?) ORDER BY criado_em, id', [ids]
  );
  for (const h of linhas) {
    if (!mapa.has(h.pedido_id)) mapa.set(h.pedido_id, []);
    mapa.get(h.pedido_id).push({ status: h.status, data: h.criado_em });
  }
  return mapa;
}

module.exports = { STATUS, registrarStatus, gerarCodigoRastreio, carregarHistoricos };
