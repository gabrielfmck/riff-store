/*
 * Banco de dados em memória para os testes. Responde às consultas que o motor de preços e o
 * cancelamento fazem, no mesmo formato do mysql2: [linhas]. Cada consulta fica registrada em
 * `consultas`, para os testes conferirem, por exemplo, o uso de FOR UPDATE.
 * Uma consulta desconhecida gera erro: assim, uma mudança no SQL não passa despercebida.
 */
function bancoFalso(dados = {}) {
  const d = {
    configuracoes: [], campanhas: [], produtos: [], variacoes: [], kits: [], kitItens: [], regrasProgressivas: [],
    cupons: [], categorias: [], newsletter: [], usosCupom: [], pedidos: [], itensPedido: [], historico: [], cashback: [],
    ...dados
  };
  const consultas = [];

  async function query(sql, params = []) {
    const texto = sql.replace(/\s+/g, ' ').trim();
    consultas.push(texto);

    // ---------------------------------------------------------------- Regras, campanhas e catálogo
    if (texto.includes('FROM configuracoes')) return [d.configuracoes];
    if (texto.includes('FROM campanhas')) return [d.campanhas];
    if (texto.startsWith('SELECT * FROM produtos WHERE id IN')) {
      return [d.produtos.filter(p => params[0].includes(p.id) && p.ativo !== 0).map(p => ({ ...p }))];
    }
    if (texto.includes('FROM produto_variacoes WHERE produto_id IN')) {
      return [d.variacoes.filter(v => params[0].includes(v.produto_id)).map(v => ({ ...v }))];
    }

    // ---------------------------------------------------------------- Kits e desconto progressivo
    if (texto.includes('FROM kits WHERE')) return [d.kits];
    if (texto.includes('FROM kit_itens')) return [d.kitItens.filter(i => params[0].includes(i.kit_id))];
    if (texto.includes('FROM regras_progressivas')) return [d.regrasProgressivas];

    // ---------------------------------------------------------------- Cupons
    if (texto.startsWith('SELECT * FROM cupons WHERE codigo')) return [d.cupons.filter(c => c.codigo === params[0]).map(c => ({ ...c }))];
    if (texto.startsWith('SELECT nome FROM categorias')) return [d.categorias.filter(c => c.id === params[0])];
    if (texto.includes('FROM cupons_uso WHERE cupom_id = ? AND (')) {
      const emails = params[2] || [];
      const total = d.usosCupom.filter(u => u.cupom_id === params[0] && (u.usuario_id === params[1] || emails.includes(u.email))).length;
      return [[{ total }]];
    }
    if (texto.includes('FROM cupons_uso WHERE cupom_id = ?')) {
      return [[{ total: d.usosCupom.filter(u => u.cupom_id === params[0]).length }]];
    }
    if (texto.includes('FROM newsletter')) return [d.newsletter.filter(n => params[0].includes(n.email))];
    if (texto.startsWith('DELETE FROM cupons_uso WHERE pedido_id')) {
      d.usosCupom = d.usosCupom.filter(u => u.pedido_id !== params[0]);
      return [{ affectedRows: 1 }];
    }

    // ---------------------------------------------------------------- Cashback
    if (texto.includes('SUM(valor), 0) AS saldo FROM cashback_movimentos WHERE usuario_id')) {
      return [[{ saldo: d.cashback.filter(m => m.usuario_id === params[0]).reduce((s, m) => s + m.valor, 0) }]];
    }
    if (texto.startsWith('SELECT usuario_id, tipo, valor FROM cashback_movimentos WHERE pedido_id')) {
      return [d.cashback.filter(m => m.pedido_id === params[0] && ['uso', 'credito'].includes(m.tipo)).map(m => ({ ...m }))];
    }
    if (texto.startsWith("INSERT INTO cashback_movimentos (usuario_id, pedido_id, tipo, valor) VALUES (?, ?, 'uso', ?)")) {
      d.cashback.push({ usuario_id: params[0], pedido_id: params[1], tipo: 'uso', valor: params[2] });
      return [{ affectedRows: 1 }];
    }
    if (texto.startsWith('INSERT INTO cashback_movimentos (usuario_id, pedido_id, tipo, valor) VALUES (?, ?, ?, ?)')) {
      d.cashback.push({ usuario_id: params[0], pedido_id: params[1], tipo: params[2], valor: params[3] });
      return [{ affectedRows: 1 }];
    }
    // Crédito do pedido pago: uma vez só, e apenas com pagamento aprovado e valor a creditar.
    if (texto.startsWith('INSERT INTO cashback_movimentos (usuario_id, pedido_id, tipo, valor) SELECT')) {
      const p = d.pedidos.find(x => x.id === params[0]);
      const pode = p && p.cashback_ganho > 0 && p.situacao_pagamento === 'aprovado' &&
        !d.cashback.some(m => m.pedido_id === p.id && m.tipo === 'credito');
      if (pode) d.cashback.push({ usuario_id: p.usuario_id, pedido_id: p.id, tipo: 'credito', valor: p.cashback_ganho });
      return [{ affectedRows: pode ? 1 : 0 }];
    }

    // ---------------------------------------------------------------- Pedidos e estoque
    if (texto.startsWith('SELECT id, usuario_id, status, situacao_pagamento FROM pedidos WHERE id')) {
      return [d.pedidos.filter(p => p.id === params[0]).map(p => ({ ...p }))];
    }
    if (texto.startsWith("SELECT id FROM pedidos WHERE situacao_pagamento = 'pendente' AND pagamento_expira_em < NOW()")) {
      return [d.pedidos.filter(p => p.situacao_pagamento === 'pendente' && p.pagamento_expira_em < new Date()).map(p => ({ id: p.id }))];
    }
    if (texto.startsWith("UPDATE pedidos SET status = 'cancelado', situacao_pagamento = ? WHERE id")) {
      const p = d.pedidos.find(x => x.id === params[1]);
      Object.assign(p, { status: 'cancelado', situacao_pagamento: params[0] });
      return [{ affectedRows: 1 }];
    }
    if (texto.startsWith("UPDATE pedidos SET situacao_pagamento = 'expirado', status = 'cancelado' WHERE id")) {
      const p = d.pedidos.find(x => x.id === params[0] && x.situacao_pagamento === 'pendente');
      if (p) Object.assign(p, { status: 'cancelado', situacao_pagamento: 'expirado' });
      return [{ affectedRows: p ? 1 : 0 }];
    }
    if (texto.startsWith('INSERT INTO pedidos_historico')) {
      d.historico.push({ pedido_id: params[0], status: params[1] || 'cancelado' });
      return [{ insertId: d.historico.length }];
    }
    if (texto.startsWith('SELECT produto_id, variacao_id, quantidade FROM itens_pedido')) {
      return [d.itensPedido.filter(i => i.pedido_id === params[0])];
    }
    if (texto.startsWith('UPDATE produtos SET estoque = estoque + ?')) {
      d.produtos.find(p => p.id === params[1]).estoque += params[0];
      return [{ affectedRows: 1 }];
    }
    if (texto.startsWith('UPDATE produto_variacoes SET estoque = estoque + ?')) {
      d.variacoes.find(v => v.id === params[1]).estoque += params[0];
      return [{ affectedRows: 1 }];
    }
    throw new Error(`Consulta não prevista no banco falso: ${texto}`);
  }

  // Transações: a conexão usa as mesmas consultas e registra o que foi confirmado ou desfeito.
  const transacoes = { iniciadas: 0, confirmadas: 0, desfeitas: 0, liberadas: 0 };
  const conexao = {
    query,
    async beginTransaction() { transacoes.iniciadas++; },
    async commit() { transacoes.confirmadas++; },
    async rollback() { transacoes.desfeitas++; },
    release() { transacoes.liberadas++; }
  };

  return { query, dados: d, consultas, transacoes, async getConnection() { return conexao; } };
}

module.exports = { bancoFalso };
