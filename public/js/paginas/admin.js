/* Controlador da página admin.html.
 * Painel com seções selecionadas pelo fragmento # da URL.
 * Cada carregador busca dados da API e monta tabelas, cards ou formulários.
 * A interface confere o perfil, e as rotas do servidor também exigem administrador.
 */
// Painel administrativo: resumo, produtos, pedidos, usuários, avaliações, mensagens e configurações.
$(function () {
  const { api, esc, moeda, data, dataHora, aviso, mostrarErros, limparErros, exigirLogin, estrelas } = RS;
  const STATUS = [['recebido', 'Recebido'], ['em_separacao', 'Em separação'], ['enviado', 'Enviado'], ['entregue', 'Entregue']];
  const NOME_STATUS = { ...Object.fromEntries(STATUS), cancelado: 'Cancelado' };
  const SITUACOES = { pendente: 'Aguardando pagamento', aprovado: 'Pago', expirado: 'Vencido', cancelado: 'Cancelado pelo cliente', estornado: 'Estornado' };
  const ASSUNTOS = { duvida: 'Dúvida sobre produto', pedido: 'Meu pedido', troca: 'Troca ou devolução', sugestao: 'Sugestão', outro: 'Outro assunto' };
  const PAGAMENTOS = { pix: 'Pix', cartao: 'Cartão de crédito', boleto: 'Boleto' };
  const num = id => `#${String(id).padStart(4, '0')}`;

  let produtos = [];
  let categorias = [];
  let pedidos = [];

  // As rotas do painel só respondem a administradores; a página também confere o perfil
  exigirLogin('admin').then(() => {
    $('#admin').prop('hidden', false);
    $('#data-hoje').text(new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full' }).format(new Date()));
    api('GET', '/api/categorias').then(c => {
      categorias = c;
      $('#p-categoria').html(c.map(x => `<option value="${x.id}">${esc(x.nome)}</option>`).join(''));
      $('#filtro-cat-admin').append(c.map(x => `<option value="${esc(x.slug)}">${esc(x.nome)}</option>`).join(''));
      $('#c-categoria').append(c.map(x => `<option value="${x.id}">${esc(x.nome)}</option>`).join(''));
      $('#ca-categoria, #rp-categoria').append(c.map(x => `<option value="${x.id}">${esc(x.nome)}</option>`).join(''));
    });
    abrirSecao();
    carregarImagens();
  });

  // ------------------------------------------------------------------ Navegação por seções (#hash)
  const carregadores = {
    dashboard: carregarResumo, relatorios: carregarRelatorios, produtos: carregarProdutos, categorias: carregarCategorias, cupons: carregarCupons, promocoes: carregarPromocoes, banners: carregarBanners, anuncios: carregarAnuncios, 'avise-me': carregarAviseMe, newsletter: carregarNewsletter, pedidos: carregarPedidos, usuarios: carregarUsuarios,
    avaliacoes: carregarAvaliacoes, mensagens: carregarMensagens, configuracoes: carregarConfig, historico: carregarHistorico
  };
  function abrirSecao() {
    // O # da URL seleciona o painel e permite voltar a ele por um link direto, sem criar outro HTML.
    const secao = location.hash.slice(1) in carregadores ? location.hash.slice(1) : 'dashboard';
    $('[data-painel]').prop('hidden', true);
    $(`[data-painel="${secao}"]`).prop('hidden', false);
    $('[data-secao]').removeClass('active').removeAttr('aria-current');
    $(`[data-secao="${secao}"]`).addClass('active').attr('aria-current', 'page');
    document.title = `${$(`[data-secao="${secao}"]`).text().trim()} | Painel Riff Store`;
    carregadores[secao]();
  }
  window.addEventListener('hashchange', abrirSecao);

  const erroTabela = (cols) => err => `<tr><td colspan="${cols}" class="text-danger">${esc(err.erro)}</td></tr>`;

  // ------------------------------------------------------------------ Paginação (compartilhada)
  // As listas pequenas (produtos, usuários, avaliações, mensagens, newsletter) são paginadas aqui no
  // navegador; pedidos são paginados pelo servidor, que devolve só a página pedida.
  // Cada lista tem um <div id="pag-NOME"> abaixo da tabela e uma função que a redesenha.
  const POR_PAGINA = 20;
  const paginaDe = {};
  const redesenhar = {};
  function paginar(nome, lista) {
    const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
    const pagina = Math.min(paginaDe[nome] || 1, paginas);
    paginaDe[nome] = pagina;
    desenharPaginacao(nome, pagina, paginas, lista.length);
    return lista.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);
  }
  // "Mostrando 21–40 de 57" + botões. Com muitas páginas, mostra a primeira, a última e as vizinhas da atual.
  function desenharPaginacao(nome, pagina, paginas, total, porPagina = POR_PAGINA) {
    if (!total) return $(`#pag-${nome}`).empty();
    const de = (pagina - 1) * porPagina + 1;
    const ate = Math.min(pagina * porPagina, total);
    const numeros = [...new Set([1, pagina - 1, pagina, pagina + 1, paginas])].filter(n => n >= 1 && n <= paginas).sort((a, b) => a - b);
    const botao = (n, conteudo, rotulo, ativo = false, desativado = false) =>
      `<li class="page-item ${ativo ? 'active' : ''} ${desativado ? 'disabled' : ''}"><button type="button" class="page-link" data-lista="${nome}" data-ir-pagina="${n}" aria-label="${rotulo}" ${ativo ? 'aria-current="page"' : ''} ${desativado ? 'disabled' : ''}>${conteudo}</button></li>`;
    let itens = botao(pagina - 1, '<i class="bi bi-chevron-left" aria-hidden="true"></i>', 'Página anterior', false, pagina === 1);
    numeros.forEach((n, i) => {
      if (i && n - numeros[i - 1] > 1) itens += '<li class="page-item disabled"><span class="page-link">…</span></li>';
      itens += botao(n, n, `Página ${n}`, n === pagina);
    });
    itens += botao(pagina + 1, '<i class="bi bi-chevron-right" aria-hidden="true"></i>', 'Próxima página', false, pagina === paginas);
    $(`#pag-${nome}`).html(`
      <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mt-3">
        <small class="text-secondary">Mostrando ${de}–${ate} de ${total}</small>
        ${paginas > 1 ? `<nav aria-label="Páginas"><ul class="pagination pagination-sm mb-0">${itens}</ul></nav>` : ''}
      </div>`);
  }
  $(document).on('click', '[data-ir-pagina]', function () {
    const nome = $(this).data('lista');
    paginaDe[nome] = Number($(this).data('irPagina'));
    redesenhar[nome]();
    // Leva o topo da lista para a tela, onde o usuário continua a leitura.
    $(`#pag-${nome}`).closest('section')[0].scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  // Mudou um filtro: volta para a primeira página.
  const filtrar = nome => () => { paginaDe[nome] = 1; redesenhar[nome](); };

  // ------------------------------------------------------------------ Seleção e ações em lote (compartilhada)
  // A seleção fica guardada por lista e sobrevive à troca de página e de filtro.
  const selecionados = { produtos: new Set(), avaliacoes: new Set(), mensagens: new Set() };
  const caixaSelecao = (nome, id, rotulo) =>
    `<input class="form-check-input m-0" type="checkbox" data-selecionar="${nome}" value="${id}" ${selecionados[nome].has(id) ? 'checked' : ''} aria-label="Selecionar ${rotulo}">`;
  // Atualiza a barra de ações e a caixa "selecionar todos da página" (marcada, vazia ou parcial).
  function atualizarLote(nome) {
    const qtd = selecionados[nome].size;
    $(`#lote-${nome}`).prop('hidden', !qtd).find('[data-qtd]').text(`${qtd} ${qtd === 1 ? 'selecionado' : 'selecionados'}`);
    const $caixas = $(`[data-selecionar="${nome}"]`);
    const marcadas = $caixas.filter(':checked').length;
    $(`[data-selecionar-pagina="${nome}"]`).prop({ checked: marcadas > 0 && marcadas === $caixas.length, indeterminate: marcadas > 0 && marcadas < $caixas.length });
  }
  // Depois de recarregar, tira da seleção o que não existe mais (excluído em outra aba, por exemplo).
  function podarSelecao(nome, lista) {
    const existentes = new Set(lista.map(x => x.id));
    selecionados[nome].forEach(id => { if (!existentes.has(id)) selecionados[nome].delete(id); });
  }
  $(document)
    .on('change', '[data-selecionar]', function () {
      const nome = $(this).data('selecionar');
      selecionados[nome][this.checked ? 'add' : 'delete'](Number(this.value));
      atualizarLote(nome);
    })
    .on('change', '[data-selecionar-pagina]', function () {
      const nome = $(this).data('selecionarPagina');
      $(`[data-selecionar="${nome}"]`).prop('checked', this.checked).each(function () { selecionados[nome][this.checked ? 'add' : 'delete'](Number(this.value)); });
      atualizarLote(nome);
    })
    .on('click', '[data-limpar-selecao]', function () {
      const nome = $(this).data('limparSelecao');
      selecionados[nome].clear();
      $(`[data-selecionar="${nome}"]`).prop('checked', false);
      atualizarLote(nome);
    })
    .on('click', '[data-lote]', async function () {
      const nome = $(this).data('lote');
      const acao = $(this).data('acao');
      const ids = [...selecionados[nome]];
      if (acao === 'excluir') {
        const avisos = {
          produtos: 'Produtos que já têm vendas serão apenas desativados (saem da loja, mas ficam no histórico).',
          avaliacoes: 'As avaliações somem da loja e saem da média dos produtos.',
          mensagens: 'As mensagens e as respostas serão apagadas do painel e da conta dos clientes.'
        };
        if (!(await RS.confirmar({ titulo: `Excluir ${ids.length} ${ids.length === 1 ? 'item' : 'itens'}?`, mensagem: `${avisos[nome]} Não dá para desfazer.`, botao: 'Excluir' }))) return;
      }
      const $botoes = $(`#lote-${nome} button`).prop('disabled', true);
      api('POST', '/api/admin/lote', { recurso: nome, acao, ids })
        .then(r => {
          aviso(r.mensagem, 'sucesso');
          selecionados[nome].clear();
          carregadores[nome]();
          if (nome === 'mensagens') api('GET', '/api/admin/resumo').then(atualizarBadges);
        })
        .catch(err => aviso(err.erro, 'erro'))
        .finally(() => $botoes.prop('disabled', false));
    });
  const statusBadge = s => `<span class="rs-status rs-status-${s}">${NOME_STATUS[s]}</span>`;

  function atualizarBadges(r) {
    $('#badge-pedidos').text(r.pedidos.aguardando).prop('hidden', !r.pedidos.aguardando);
    $('#badge-mensagens').text(r.mensagensNaoLidas).prop('hidden', !r.mensagensNaoLidas);
    $('#badge-estoque').text(r.alertasEstoque).prop('hidden', !r.alertasEstoque)
      .attr('title', `${r.alertasEstoque} ${r.alertasEstoque === 1 ? 'produto' : 'produtos'} com estoque baixo`);
  }

  // ------------------------------------------------------------------ Dashboard
  function carregarResumo() {
    api('GET', '/api/admin/resumo').then(r => {
      atualizarBadges(r);
      const cards = [
        ['bi-box-seam', r.produtos.total, 'Produtos cadastrados', `${r.produtos.esgotados} esgotados · ${r.produtos.estoqueBaixo} com estoque baixo`],
        ['bi-receipt', r.pedidos.hoje, 'Pedidos hoje', `${r.pedidos.aguardando} aguardando separação`, true],
        ['bi-people', r.usuarios, 'Clientes', 'contas cadastradas'],
        ['bi-cash-coin', moeda(r.pedidos.faturamento30), 'Vendas em 30 dias', `${r.mensagensNaoLidas} mensagens não lidas`]
      ];
      $('#indicadores').html(cards.map(([ic, v, rot, sub, verm]) => `
        <div class="col-sm-6 col-xl-3">
          <div class="rs-indicador"><span class="icone ${verm ? 'vermelho' : ''}"><i class="bi ${ic}"></i></span>
            <div><div class="valor">${v}</div><div class="rot fw-semibold text-dark">${rot}</div><div class="rot">${sub}</div></div></div>
        </div>`).join(''));

      desenharEstoqueBaixo(r);
      $('#tabela-recentes').html(r.recentes.map(p => `
        <tr><td><strong>${num(p.id)}</strong></td><td>${esc(p.nome_cliente)}</td><td>${data(p.criado_em)}</td><td>${moeda(p.total)}</td><td>${statusBadge(p.status)}</td></tr>`).join('')
        || '<tr><td colspan="5" class="text-secondary">Nenhum pedido ainda.</td></tr>');

      // gráfico de barras simples com os últimos 7 dias
      const dias = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(); d.setDate(d.getDate() - i);
        const chave = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const v = r.vendas.find(x => x.dia === chave);
        dias.push({ rot: d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', ''), total: v ? Number(v.total) : 0 });
      }
      const max = Math.max(...dias.map(d => d.total), 1);
      $('#grafico-vendas').html(dias.map(d => `
        <div class="barra" title="${moeda(d.total)}">
          <strong>${d.total ? moeda(d.total).replace(/,\d+$/, '') : ''}</strong>
          <div style="height:${Math.max(2, (d.total / max) * 100)}%"></div><span>${d.rot}</span>
        </div>`).join(''));
    }).catch(err => aviso(err.erro, 'erro'));
  }

  // Alertas de estoque: o nível vem com ícone e texto, não só com cor.
  function desenharEstoqueBaixo(r) {
    const total = r.alertasEstoque;
    $('#total-estoque-baixo').text(total ? `(${total} ${total === 1 ? 'produto' : 'produtos'})` : '');
    const nivel = estoque => (estoque === 0
      ? '<span class="rs-nivel-estoque esgotado"><i class="bi bi-x-octagon-fill" aria-hidden="true"></i> Esgotado</span>'
      : `<span class="rs-nivel-estoque baixo"><i class="bi bi-exclamation-triangle-fill" aria-hidden="true"></i> ${estoque} ${estoque === 1 ? 'unidade' : 'unidades'}</span>`);
    $('#lista-estoque-baixo').html(r.estoqueBaixo.map(i => `
      <li>
        <img src="${esc(i.imagem)}" alt="" width="44" height="44" loading="lazy">
        <div class="flex-grow-1 min-w-0">
          <a class="fw-semibold d-block text-truncate" href="produto.html?slug=${encodeURIComponent(i.slug)}" target="_blank">${esc(i.nome)}</a>
          <span class="small text-secondary">${esc(i.banda)}</span>
          ${i.tamanhos.length ? `<ul class="rs-tamanhos-alerta" aria-label="Tamanhos com estoque baixo">${i.tamanhos.map(t => `
            <li class="${t.estoque === 0 ? 'esgotado' : ''}"><strong>${esc(t.tamanho)}</strong> ${t.estoque === 0 ? 'esgotado' : `${t.estoque} un.`}</li>`).join('')}</ul>` : ''}
        </div>
        ${i.tamanhos.length ? '' : nivel(i.estoque)}
      </li>`).join('') || '<li class="text-secondary small"><i class="bi bi-check-circle me-1" aria-hidden="true"></i>Nenhum produto com estoque baixo.</li>');
    $('#ver-estoque-baixo').prop('hidden', !total).text(total > r.estoqueBaixo.length ? `Ver todos os ${total}` : 'Ajustar estoque');
  }
  // O atalho abre a lista de produtos já filtrada pelo estoque baixo.
  $('#ver-estoque-baixo').on('click', () => $('#filtro-situacao').val('baixo'));

  // ------------------------------------------------------------------ Relatórios
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const isoDia = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const compacto = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
  const moedaCompacta = v => (v >= 1000 ? `R$ ${compacto.format(v)}` : moeda(v).replace(/,00$/, ''));
  const inteiro = v => new Intl.NumberFormat('pt-BR').format(v);
  const pct = (v, total) => (total ? `${(v / total * 100).toFixed(1).replace('.', ',').replace(/,0$/, '')}%` : '0%');
  const rotuloChave = (chave, mes) => {
    const [a, m, d] = chave.split('-');
    return mes ? `${MESES[m - 1]}/${a.slice(2)}` : `${d}/${m}`;
  };

  function definirPeriodo(tipo) {
    const ate = new Date();
    const de = tipo === 'ano' ? new Date(ate.getFullYear(), 0, 1) : new Date(ate.getFullYear(), ate.getMonth(), ate.getDate() - (Number(tipo) - 1));
    $('#rel-de').val(isoDia(de));
    $('#rel-ate').val(isoDia(ate));
    $('[data-periodo]').attr('aria-pressed', 'false').removeClass('active');
    $(`[data-periodo="${tipo}"]`).attr('aria-pressed', 'true').addClass('active');
  }

  function carregarRelatorios() {
    if (!$('#rel-de').val() || !$('#rel-ate').val()) definirPeriodo('30');
    const de = $('#rel-de').val();
    const ate = $('#rel-ate').val();
    if (de > ate) { mostrarErros($('#form-periodo'), { ate: 'A data final deve ser depois da inicial.' }); return; }
    limparErros($('#form-periodo'));
    const qs = `de=${encodeURIComponent(de)}&ate=${encodeURIComponent(ate)}`;
    $('[data-csv]').each(function () { this.href = `/api/admin/relatorios/csv?tipo=${$(this).data('csv')}&${qs}`; });
    $('#csv-pedidos').attr('href', `/api/admin/relatorios/csv?tipo=pedidos&${qs}`);
    $('#rel-vendas, #rel-categorias, #rel-pagamentos').html('<div class="rs-esqueleto" style="height:160px"></div>');
    api('GET', `/api/admin/relatorios?${qs}`).then(desenharRelatorio).catch(err => aviso(err.erro, 'erro'));
  }
  $('[data-periodo]').on('click', function () { definirPeriodo(String($(this).data('periodo'))); carregarRelatorios(); });
  $('#rel-de, #rel-ate').on('change', () => $('[data-periodo]').attr('aria-pressed', 'false').removeClass('active'));
  $('#form-periodo').on('submit', function (e) { e.preventDefault(); carregarRelatorios(); });

  function desenharRelatorio(r) {
    const { resumo, periodo } = r;
    const fmtData = d => d.split('-').reverse().join('/');
    $('#rel-legenda').text(`${fmtData(periodo.de)} a ${fmtData(periodo.ate)} (${periodo.dias} ${periodo.dias === 1 ? 'dia' : 'dias'}). `
      + (resumo.cancelados ? `${resumo.cancelados} ${resumo.cancelados === 1 ? 'pedido cancelado não entra' : 'pedidos cancelados não entram'} nas somas.` : 'Nenhum pedido cancelado no período.'));

    const tiles = [
      ['Faturamento', moeda(resumo.faturamento), `${moeda(resumo.frete)} de frete`],
      ['Pedidos', inteiro(resumo.pedidos), `${inteiro(resumo.clientes)} ${resumo.clientes === 1 ? 'cliente' : 'clientes'}`],
      ['Ticket médio', moeda(resumo.ticketMedio), 'faturamento ÷ pedidos'],
      ['Itens vendidos', inteiro(resumo.itens), resumo.pedidos ? `${(resumo.itens / resumo.pedidos).toFixed(1).replace('.', ',')} por pedido` : '–'],
      ['Descontos concedidos', moeda(resumo.descontos), 'promoções, cupons e Pix']
    ];
    $('#rel-indicadores').html(tiles.map(([rot, valor, sub]) => `
      <div class="col-6 col-lg"><div class="rs-stat"><span class="rot">${rot}</span><strong class="valor">${valor}</strong><span class="sub">${sub}</span></div></div>`).join(''));

    // Vendas no tempo: colunas (por dia ou, em períodos longos, por mês)
    const mes = periodo.agrupamento === 'mes';
    $('#titulo-rel-vendas').text(mes ? 'Vendas por mês' : 'Vendas por dia');
    $('#rel-vendas-col').text(mes ? 'Mês' : 'Data');
    graficoColunas($('#rel-vendas'), r.vendas.map(v => ({
      rotulo: rotuloChave(v.chave, mes), valor: v.total,
      dica: `${mes ? rotuloChave(v.chave, true) : fmtData(v.chave)}\n${moeda(v.total)}\n${v.pedidos} ${v.pedidos === 1 ? 'pedido' : 'pedidos'}`
    })));
    $('#rel-vendas').attr('aria-label', `Gráfico de colunas: total vendido ${mes ? 'por mês' : 'por dia'} no período. Os valores estão na tabela abaixo.`);
    $('#rel-vendas-tabela').html(r.vendas.map(v => `<tr><td>${mes ? rotuloChave(v.chave, true) : fmtData(v.chave)}</td><td class="text-end">${v.pedidos}</td><td class="text-end">${moeda(v.total)}</td></tr>`).join(''));

    // Categorias e formas de pagamento: barras horizontais (comparação de valores)
    const totalCat = r.categorias.reduce((s, c) => s + c.receita, 0);
    graficoBarras($('#rel-categorias'), r.categorias.map(c => ({
      rotulo: c.categoria, valor: c.receita, texto: `${moedaCompacta(c.receita)} · ${pct(c.receita, totalCat)}`,
      dica: `${c.categoria}\n${moeda(c.receita)} (${pct(c.receita, totalCat)})\n${inteiro(c.quantidade)} ${c.quantidade === 1 ? 'unidade' : 'unidades'}`
    })), 'Nenhuma venda no período.');
    $('#rel-categorias-tabela').html(r.categorias.map(c => `<tr><td>${esc(c.categoria)}</td><td class="text-end">${inteiro(c.quantidade)}</td><td class="text-end">${moeda(c.receita)}</td></tr>`).join('')
      || '<tr><td colspan="3" class="text-secondary">Nenhuma venda no período.</td></tr>');

    const totalPag = r.pagamentos.reduce((s, c) => s + c.total, 0);
    graficoBarras($('#rel-pagamentos'), r.pagamentos.map(c => ({
      rotulo: c.nome, valor: c.total, texto: `${moedaCompacta(c.total)} · ${pct(c.total, totalPag)}`,
      dica: `${c.nome}\n${moeda(c.total)} (${pct(c.total, totalPag)})\n${c.pedidos} ${c.pedidos === 1 ? 'pedido' : 'pedidos'}`
    })), 'Nenhuma venda no período.');
    $('#rel-pagamentos-tabela').html(r.pagamentos.map(c => `<tr><td>${esc(c.nome)}</td><td class="text-end">${c.pedidos}</td><td class="text-end">${moeda(c.total)}</td><td class="text-end">${pct(c.total, totalPag)}</td></tr>`).join('')
      || '<tr><td colspan="4" class="text-secondary">Nenhuma venda no período.</td></tr>');

    $('#rel-produtos').html(r.maisVendidos.map((p, i) => `
      <tr><td class="text-secondary">${i + 1}</td>
        <td><a class="fw-semibold" href="produto.html?slug=${encodeURIComponent(p.slug)}" target="_blank">${esc(p.nome)}</a><br><span class="small text-secondary">${esc(p.banda)} · ${esc(p.categoria)}</span></td>
        <td class="text-end">${inteiro(p.quantidade)}</td><td class="text-end text-nowrap">${moeda(p.receita)}</td></tr>`).join('')
      || '<tr><td colspan="4" class="text-secondary">Nenhuma venda no período.</td></tr>');

    const TIPOS = { percentual: 'Percentual', valor: 'Valor fixo', frete_gratis: 'Frete grátis' };
    $('#rel-cupons').html(r.cupons.map(c => `
      <tr><td><code>${esc(c.codigo)}</code><br><span class="small text-secondary">${TIPOS[c.tipo] || ''}</span></td>
        <td class="text-end">${c.usos}</td><td class="text-end text-nowrap">${moeda(c.desconto)}</td><td class="text-end text-nowrap">${moeda(c.vendas)}</td></tr>`).join('')
      || '<tr><td colspan="4" class="text-secondary">Nenhum cupom usado no período.</td></tr>');
  }

  // Escala com valores redondos (1, 2, 2,5 ou 5 × potência de 10) e 4 divisões no máximo.
  function escala(max) {
    if (max <= 0) return { topo: 100, passo: 25 };
    const bruto = max / 4;
    const pot = 10 ** Math.floor(Math.log10(bruto));
    const passo = [1, 2, 2.5, 5, 10].map(m => m * pot).find(x => x >= bruto);
    return { topo: Math.ceil(max / passo) * passo, passo };
  }

  // Perto das bordas, o rótulo da coluna se alinha para dentro do gráfico em vez de ficar centralizado.
  const ladoRotulo = (i, n) => (n > 4 && i >= n - 2 ? 'fim' : n > 4 && i <= 1 ? 'inicio' : '');
  // Colunas finas com dica ao passar o mouse; só a maior coluna recebe o valor escrito.
  function graficoColunas($alvo, dados) {
    const max = Math.max(0, ...dados.map(d => d.valor));
    const { topo, passo } = escala(max);
    // Um rótulo de data a cada ~64px de largura, e nenhum colado à borda direita (não seria cortado, mas vazaria).
    const largura = Math.max($alvo.width() || 600, 100); // width() já desconta o espaço da escala
    const faixa = largura / dados.length;
    const salto = Math.ceil(dados.length / Math.max(2, Math.floor(largura / 64)));
    const mostrarRotulo = i => i % salto === 0 && (dados.length - i - 0.5) * faixa >= 20;
    const iMax = max > 0 ? dados.findIndex(d => d.valor === max) : -1;
    const linhas = [];
    for (let v = 0; v <= topo + 1e-9; v += passo) linhas.push(v);
    $alvo.html(`
      <div class="rs-colunas-grade" aria-hidden="true">${linhas.map(v => `<div style="bottom:${v / topo * 100}%"><span>${moedaCompacta(v)}</span></div>`).join('')}</div>
      <div class="rs-colunas-plot">${dados.map((d, i) => `
        <div class="rs-coluna-faixa" data-dica="${esc(d.dica)}">
          ${i === iMax ? `<span class="rs-coluna-valor ${ladoRotulo(i, dados.length)}" style="bottom:${d.valor / topo * 100}%">${moedaCompacta(d.valor)}</span>` : ''}
          <div class="rs-coluna" style="height:${d.valor / topo * 100}%"></div>
        </div>`).join('')}</div>
      <div class="rs-colunas-eixo" aria-hidden="true">${dados.map((d, i) => `<span>${mostrarRotulo(i) ? esc(d.rotulo) : ''}</span>`).join('')}</div>`);
  }

  // Barras horizontais: rótulo à esquerda e valor na ponta da barra.
  function graficoBarras($alvo, dados, vazio) {
    if (!dados.length) { $alvo.html(`<p class="text-secondary small mb-0">${vazio}</p>`); return; }
    const max = Math.max(...dados.map(d => d.valor), 0.01);
    $alvo.html(`<ul class="rs-barras-lista">${dados.map(d => `
      <li data-dica="${esc(d.dica)}">
        <span class="rotulo">${esc(d.rotulo)}</span>
        <span class="trilho"><span class="barra" style="width:${d.valor / max * 72}%"></span><span class="valor">${esc(d.texto)}</span></span>
      </li>`).join('')}</ul>`);
  }

  // Dica dos gráficos: uma por gráfico, posicionada sobre a marca apontada.
  $('[data-painel="relatorios"]').on('mouseenter', '[data-dica]', function () {
    const $grafico = $(this).closest('.rs-colunas, .rs-barras');
    let $dica = $grafico.children('.rs-dica');
    if (!$dica.length) $dica = $('<div class="rs-dica" role="presentation"></div>').appendTo($grafico);
    const marca = $(this).find('.rs-coluna, .barra')[0] || this;
    const g = $grafico[0].getBoundingClientRect();
    const m = marca.getBoundingClientRect();
    $dica.text(this.dataset.dica).addClass('visivel');
    const largura = $dica.outerWidth();
    const x = Math.min(Math.max(m.left - g.left + m.width / 2 - largura / 2, 0), g.width - largura);
    const y = Math.max(m.top - g.top - $dica.outerHeight() - 8, 0);
    $dica.css({ left: x, top: y });
  }).on('mouseleave', '[data-dica]', function () {
    $(this).closest('.rs-colunas, .rs-barras').children('.rs-dica').removeClass('visivel');
  });

  // ------------------------------------------------------------------ Seletor de imagens
  // Lista as imagens que já existem em public/img e preenche o campo escolhido (sem endereço externo).
  let imagens = null;
  let alvoImagem = null;
  const LIMITE_GRADE = 60;
  function carregarImagens() {
    if (!imagens) {
      imagens = api('GET', '/api/admin/imagens').then(lista => {
        $('#lista-imagens').html(lista.map(i => `<option value="${esc(i.caminho)}">`).join(''));
        $('#seletor-pasta').append([...new Set(lista.map(i => i.pasta))].map(p => `<option value="${esc(p)}">${esc(p)}</option>`).join(''));
        return lista;
      }).catch(err => { imagens = null; aviso(err.erro, 'erro'); return []; });
    }
    return imagens;
  }
  function desenharSeletor() {
    carregarImagens().then(lista => {
      if (!alvoImagem) return;
      const busca = $('#seletor-busca').val().toLowerCase().trim();
      const pasta = $('#seletor-pasta').val();
      const atuais = alvoImagem.campo.value.split(',').map(v => v.trim());
      const filtradas = lista.filter(i => (!pasta || i.pasta === pasta) && (!busca || i.caminho.toLowerCase().includes(busca)));
      $('#seletor-grade').html(filtradas.slice(0, LIMITE_GRADE).map(i => {
        const nome = i.caminho.split('/').pop();
        const escolhida = atuais.includes(i.caminho);
        return `<button type="button" class="rs-seletor-item${escolhida ? ' escolhida' : ''}" data-caminho="${esc(i.caminho)}" title="${esc(i.caminho)}" aria-pressed="${escolhida}">
          <img src="${esc(i.caminho)}" alt="" width="84" height="84" loading="lazy"><span>${esc(nome)}</span></button>`;
      }).join('') || '<p class="small text-secondary mb-0">Nenhuma imagem encontrada.</p>');
      $('#seletor-info').text(filtradas.length > LIMITE_GRADE
        ? `Mostrando ${LIMITE_GRADE} de ${filtradas.length} imagens. Use a busca para encontrar outras.`
        : `${filtradas.length} ${filtradas.length === 1 ? 'imagem' : 'imagens'}.`);
    });
  }
  function fecharSeletor(devolverFoco = true) {
    if (!alvoImagem) return;
    const botao = alvoImagem.botao;
    $(botao).attr('aria-expanded', 'false');
    $('#seletor-imagens').prop('hidden', true).appendTo('body');
    alvoImagem = null;
    if (devolverFoco) botao.focus();
  }
  $(document).on('click', '[data-escolher-imagem]', function () {
    if (alvoImagem && alvoImagem.botao === this) return fecharSeletor();
    fecharSeletor(false);
    alvoImagem = { botao: this, campo: document.getElementById(this.dataset.escolherImagem), varias: this.hasAttribute('data-varias') };
    $(this).attr('aria-expanded', 'true');
    $('#seletor-imagens').insertAfter($(this).closest('.input-group')).prop('hidden', false);
    $('#seletor-busca').val('').trigger('focus');
    desenharSeletor();
  });
  $('#seletor-busca').on('input', desenharSeletor);
  $('#seletor-pasta').on('change', desenharSeletor);
  $('#seletor-fechar').on('click', () => fecharSeletor());
  $('#seletor-grade').on('click', '[data-caminho]', function () {
    const { campo, varias } = alvoImagem;
    const caminho = this.dataset.caminho;
    if (varias) {
      const lista = campo.value.split(',').map(v => v.trim()).filter(Boolean);
      if (!lista.includes(caminho)) lista.push(caminho);
      campo.value = lista.join(',');
    } else {
      campo.value = caminho;
    }
    $(campo).trigger('change').removeClass('is-invalid');
    fecharSeletor();
  });
  // Esc fecha só a lista de imagens, sem fechar a janela do formulário.
  $('#seletor-imagens').on('keydown', function (e) {
    if (e.key === 'Escape') { e.stopPropagation(); fecharSeletor(); }
  });
  $('.modal').on('hide.bs.modal', () => fecharSeletor(false));

  // ------------------------------------------------------------------ Produtos
  // CRUD de produtos (lado do navegador)
  // READ: GET busca a lista na API e a tabela é montada com os dados escapados por esc().
  function carregarProdutos() {
    $('#tabela-produtos').html('<tr><td colspan="7"><div class="rs-esqueleto" style="height:80px"></div></td></tr>');
    return api('GET', '/api/admin/produtos').then(lista => {
      produtos = lista;
      podarSelecao('produtos', lista);
      $('#lista-bandas-admin').html([...new Set(lista.map(p => p.banda))].map(b => `<option value="${esc(b)}">`).join(''));
      desenharProdutos();
    }).catch(err => $('#tabela-produtos').html(erroTabela(7)(err)));
  }

  // Os filtros da tabela administrativa operam sobre a lista carregada para o painel.
  // Abre a página da tabela em que o produto aparece e destaca a linha dele.
  function irParaProduto(id) {
    const pos = produtosFiltrados().findIndex(p => p.id === id);
    const pagina = Math.floor(pos / POR_PAGINA) + 1;
    if (pos >= 0 && pagina !== paginaDe.produtos) { paginaDe.produtos = pagina; desenharProdutos(); }
    destacarLinha('#tabela-produtos', id);
  }
  function produtosFiltrados() {
    const busca = $('#busca-produtos').val().toLowerCase().trim();
    const cat = $('#filtro-cat-admin').val();
    const sit = $('#filtro-situacao').val();
    return produtos.filter(p =>
      (!busca || p.nome.toLowerCase().includes(busca) || p.banda.toLowerCase().includes(busca)) &&
      (!cat || p.categoria.slug === cat) &&
      (!sit || (sit === 'esgotado' && p.estoque === 0) || (sit === 'baixo' && estoqueBaixo(p)) ||
        (sit === 'promocao' && p.precoOriginal) || (sit === 'inativo' && !p.ativo)));
  }
  function desenharProdutos() {
    const lista = produtosFiltrados();
    $('#tabela-produtos').html(paginar('produtos', lista).map(p => `
      <tr class="${p.ativo ? '' : 'inativo'}" data-linha="${p.id}">
        <td>${caixaSelecao('produtos', p.id, esc(p.nome))}</td>
        <td><div class="d-flex align-items-center gap-2"><img src="${esc(p.imagem)}" alt="" width="44" height="44" loading="lazy">
          <div><strong class="d-block lh-sm">${esc(p.nome)}</strong><span class="small text-secondary">${esc(p.banda)}${p.ativo ? '' : ' · <em>inativo</em>'}</span></div></div></td>
        <td class="small">${esc(p.categoria.nome)}</td>
        <td class="text-nowrap">${moeda(p.precoFinal)}${p.precoOriginal ? `<br><small class="text-secondary text-decoration-line-through">${moeda(p.precoOriginal)}</small>` : ''}</td>
        <td>${celulaEstoque(p)}</td>
        <td class="rs-selos-admin">${RS.selos(p, { soSelos: true }) || '<span class="text-secondary small">–</span>'}</td>
        <td class="text-end text-nowrap">
          <a class="btn btn-sm btn-light" href="produto.html?slug=${encodeURIComponent(p.slug)}" target="_blank" title="Ver na loja" aria-label="Ver ${esc(p.nome)} na loja"><i class="bi bi-eye"></i></a>
          <button class="btn btn-sm btn-light" data-editar="${p.id}" title="Editar" aria-label="Editar ${esc(p.nome)}"><i class="bi bi-pencil"></i></button>
          <button class="btn btn-sm btn-light" data-duplicar="${p.id}" title="Duplicar" aria-label="Duplicar ${esc(p.nome)}"><i class="bi bi-copy"></i></button>
          <button class="btn btn-sm btn-light text-danger" data-excluir="${p.id}" title="Excluir" aria-label="Excluir ${esc(p.nome)}"><i class="bi bi-trash3"></i></button>
        </td>
      </tr>`).join('') || '<tr><td colspan="7" class="text-secondary">Nenhum produto encontrado.</td></tr>');
    atualizarLote('produtos');
  }
  redesenhar.produtos = desenharProdutos;
  // Estoque baixo: algum tamanho (no vestuário) ou o produto com 5 unidades ou menos, como no dashboard.
  function estoqueBaixo(p) {
    return p.temTamanhos && p.variacoes.length ? p.variacoes.some(v => v.estoque <= 5) : p.estoque <= 5;
  }
  // Borda de alerta: vermelha quando esgotado, amarela com 5 unidades ou menos.
  const alerta = estoque => (estoque === 0 ? 'border-danger' : estoque <= 5 ? 'border-warning' : '');

  // Vestuário mostra um campo por tamanho; os demais produtos, um campo com o total.
  function celulaEstoque(p) {
    if (!p.temTamanhos) {
      return `<label class="visually-hidden" for="est-${p.id}">Estoque de ${esc(p.nome)}</label>
        <input type="number" min="0" class="form-control form-control-sm rs-estoque-input ${alerta(p.estoque)}" id="est-${p.id}" value="${p.estoque}" data-estoque="${p.id}">`;
    }
    return `<div class="rs-estoque-tamanhos">${p.variacoes.map(v => `
        <div><label for="est-${p.id}-${v.tamanho}">${esc(v.tamanho)}</label>
          <input type="number" min="0" class="form-control form-control-sm ${alerta(v.estoque)}" id="est-${p.id}-${v.tamanho}" value="${v.estoque}"
            data-variacao="${p.id}" data-tamanho="${esc(v.tamanho)}" aria-label="Estoque de ${esc(p.nome)} no tamanho ${esc(v.tamanho)}"></div>`).join('')}
      </div><small class="text-secondary">Total: ${p.estoque}</small>`;
  }

  $('#busca-produtos').on('input', filtrar('produtos'));
  $('#filtro-cat-admin, #filtro-situacao').on('change', filtrar('produtos'));

  // Ajuste rápido de estoque direto na tabela
  $('#tabela-produtos').on('change', '[data-estoque]', function () {
    const id = $(this).data('estoque');
    const estoque = parseInt(this.value, 10);
    if (!(estoque >= 0)) { aviso('Estoque inválido.', 'erro'); return; }
    // UPDATE parcial: PATCH envia só o estoque alterado na própria tabela.
    api('PATCH', `/api/admin/produtos/${id}`, { estoque })
      .then(() => { aviso('Estoque atualizado.', 'sucesso'); carregarProdutos(); })
      .catch(err => aviso(err.erro, 'erro'));
  });

  // Ajuste rápido do estoque de um tamanho (o servidor recalcula o total)
  $('#tabela-produtos').on('change', '[data-variacao]', function () {
    const estoque = parseInt(this.value, 10);
    if (!(estoque >= 0)) { aviso('Estoque inválido.', 'erro'); return; }
    api('PATCH', `/api/admin/produtos/${$(this).data('variacao')}/variacoes/${encodeURIComponent($(this).data('tamanho'))}`, { estoque })
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarProdutos(); })
      .catch(err => aviso(err.erro, 'erro'));
  });

  $('#tabela-produtos').on('click', '[data-excluir]', async function () {
    const p = produtos.find(x => x.id === $(this).data('excluir'));
    if (!(await RS.confirmar({ titulo: 'Excluir produto?', mensagem: `"${p.nome}" será excluído. Se ele já tiver vendas, será apenas desativado (sai da loja, mas fica no histórico dos pedidos).`, botao: 'Excluir' }))) return;
    // DELETE: o servidor decide entre excluir de verdade ou só desativar (produto com vendas).
    api('DELETE', `/api/admin/produtos/${p.id}`).then(r => { aviso(r.mensagem, 'sucesso'); carregarProdutos(); }).catch(err => aviso(err.erro, 'erro'));
  });

  // Modal de produto
  const modalProduto = new bootstrap.Modal('#modal-produto');
  let editando = null;

  function paraDatetimeLocal(d) {
    if (!d) return '';
    const x = new Date(d);
    x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
    return x.toISOString().slice(0, 16);
  }

  function abrirProduto(p) {
    // O mesmo modal serve para cadastrar e editar; reset evita reaproveitar os campos do produto anterior.
    editando = p ? p.id : null;
    const $f = $('#form-produto');
    $f[0].reset();
    limparErros($f);
    $('#titulo-modal-produto').text(p ? 'Editar produto' : 'Novo produto');
    if (p) {
      $('#p-nome').val(p.nome); $('#p-banda').val(p.banda); $('#p-categoria').val(p.categoriaId);
      $('#p-preco').val(p.preco); $('#p-estoque').val(p.estoque); $('#p-descricao').val(p.descricao);
      $('#p-detalhes').val(p.detalhes || ''); $('#p-faixas').val(p.faixas.join('\n')); $('#p-ano').val(p.ano || '');
      $('#p-preco-promo').val(p.precoPromocional || '');
      $('#p-promo-fim').val(p.precoPromocional ? paraDatetimeLocal(p.promocaoFimBruto) : '');
      $('#p-imagem').val(p.imagem); $('#p-galeria').val(p.galeria.slice(1).join(','));
      $('#p-tamanhos').prop('checked', p.temTamanhos); $('#p-destaque').prop('checked', p.destaque); $('#p-ativo').prop('checked', p.ativo);
      $('#p-edicao-limitada').prop('checked', p.edicaoLimitada);
      p.variacoes.forEach(v => $(`#p-estoque-${v.tamanho}`).val(v.estoque));
    } else {
      $('#p-imagem').val('img/site/sem-imagem.svg');
      $('#p-ativo').prop('checked', true);
    }
    $('#p-previa').attr('src', $('#p-imagem').val());
    alternarTamanhos();
    modalProduto.show();
  }
  // Vestuário troca o campo de estoque total pelos campos de cada tamanho.
  // Ao ligar a opção, o total atual é dividido como sugestão (o resto vai para M e G).
  function alternarTamanhos() {
    const ligado = $('#p-tamanhos').is(':checked');
    $('#campo-estoque-total').prop('hidden', ligado);
    $('#campo-estoque-tamanhos').prop('hidden', !ligado);
    if (ligado && $('#campo-estoque-tamanhos input').toArray().every(i => i.value === '')) {
      const total = parseInt($('#p-estoque').val(), 10) || 0;
      const resto = total % 4;
      const extra = { P: resto > 2, M: resto > 0, G: resto > 1, GG: false };
      $('#campo-estoque-tamanhos input').each(function () { this.value = Math.floor(total / 4) + (extra[$(this).data('tamanho')] ? 1 : 0); });
    }
    somarTamanhos();
  }
  function somarTamanhos() {
    $('#p-estoque-soma').text($('#campo-estoque-tamanhos input').toArray().reduce((s, i) => s + (parseInt(i.value, 10) || 0), 0));
  }
  $('#p-tamanhos').on('change', alternarTamanhos);
  $('#campo-estoque-tamanhos').on('input', 'input', somarTamanhos);

  $('#novo-produto').on('click', () => abrirProduto(null));
  $('#tabela-produtos').on('click', '[data-editar]', function () { abrirProduto(produtos.find(x => x.id === $(this).data('editar'))); });
  // Duplicar: o servidor cria a cópia inativa e sem estoque; em seguida o formulário dela abre para ajustes.
  $('#tabela-produtos').on('click', '[data-duplicar]', function () {
    const $b = $(this).prop('disabled', true);
    api('POST', `/api/admin/produtos/${$b.data('duplicar')}/duplicar`)
      .then(r => {
        aviso(r.mensagem, 'sucesso');
        // Limpa busca e filtros e abre a página da tabela onde a cópia ficou (inativos vêm no fim).
        $('#busca-produtos').val(''); $('#filtro-cat-admin, #filtro-situacao').val('');
        return carregarProdutos().then(() => {
          irParaProduto(r.id);
          const copia = produtos.find(x => x.id === r.id);
          if (copia) abrirProduto(copia);
        });
      })
      .catch(err => aviso(err.erro, 'erro'))
      .finally(() => $b.prop('disabled', false));
  });
  $('#p-imagem').on('change input', function () { $('#p-previa').attr('src', this.value || 'img/site/sem-imagem.svg'); });
  $('#p-previa').on('error', function () { if (!this.src.endsWith('sem-imagem.svg')) this.src = 'img/site/sem-imagem.svg'; });
  $('#p-categoria').on('change', function () {
    const cat = categorias.find(c => String(c.id) === this.value);
    if (cat && !editando) { $('#p-tamanhos').prop('checked', cat.slug === 'camisetas'); alternarTamanhos(); }
  });

  $('#form-produto').on('submit', function (e) {
    e.preventDefault();
    const $f = $(this);
    limparErros($f);
    const d = {
      nome: $('#p-nome').val().trim(), banda: $('#p-banda').val().trim(), categoriaId: $('#p-categoria').val(),
      preco: $('#p-preco').val(), estoque: $('#p-estoque').val(), descricao: $('#p-descricao').val().trim(),
      detalhes: $('#p-detalhes').val().trim(), faixas: $('#p-faixas').val().trim(), ano: $('#p-ano').val(),
      precoPromocional: $('#p-preco-promo').val(),
      promocaoFim: $('#p-promo-fim').val() ? new Date($('#p-promo-fim').val()).toISOString() : '',
      imagem: $('#p-imagem').val().trim(), galeria: $('#p-galeria').val().trim(),
      temTamanhos: $('#p-tamanhos').is(':checked'), destaque: $('#p-destaque').is(':checked'), ativo: $('#p-ativo').is(':checked'),
      edicaoLimitada: $('#p-edicao-limitada').is(':checked'),
      variacoes: Object.fromEntries($('#campo-estoque-tamanhos input').toArray().map(i => [$(i).data('tamanho'), i.value]))
    };
    // validação no navegador (o servidor valida de novo)
    const erros = {};
    if (d.nome.length < 3) erros.nome = 'Informe o nome do produto.';
    if (!d.banda) erros.banda = 'Informe a banda.';
    if (!(Number(d.preco) > 0)) erros.preco = 'Preço inválido.';
    if (d.temTamanhos) {
      Object.entries(d.variacoes).forEach(([t, v]) => { if (v === '' || Number(v) < 0) erros[`estoque_${t}`] = 'Inválido.'; });
    } else if (d.estoque === '' || Number(d.estoque) < 0) {
      erros.estoque = 'Estoque inválido.';
    }
    if (d.descricao.length < 10) erros.descricao = 'Escreva uma descrição.';
    if (!d.imagem) erros.imagem = 'Informe a imagem.';
    if (d.precoPromocional && Number(d.precoPromocional) >= Number(d.preco)) erros.precoPromocional = 'Deve ser menor que o preço normal.';
    if (d.precoPromocional && !d.promocaoFim) erros.promocaoFim = 'Informe até quando vale.';
    if (Object.keys(erros).length) return mostrarErros($f, erros);

    // CREATE ou UPDATE: o mesmo formulário serve para os dois; "editando" guarda o id do produto aberto.
    // POST cria um registro novo; PUT substitui os dados do registro existente.
    const req = editando ? api('PUT', `/api/admin/produtos/${editando}`, d) : api('POST', '/api/admin/produtos', d);
    req.then(r => {
      aviso(r.mensagem, 'sucesso');
      modalProduto.hide();
      // O cadastro devolve o id novo; na edição, o id é o do produto aberto.
      const id = r.id || editando;
      // Limpa a busca da tabela para o produto salvo aparecer, e destaca a linha dele.
      $('#busca-produtos').val('');
      carregarProdutos().then(() => {
        irParaProduto(id);
      });
    })
      .catch(err => (Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')));
  });

  // Destaca por alguns segundos a linha que acabou de ser cadastrada ou editada e rola até ela.
  function destacarLinha(tabela, id) {
    const $linha = $(`${tabela} [data-linha="${Number(id)}"]`);
    if (!$linha.length) return;
    $linha[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
    $linha.removeClass('rs-linha-nova');
    void $linha[0].offsetWidth; // reinicia a animação se a mesma linha for salva de novo
    $linha.addClass('rs-linha-nova');
  }

  // ---------------------------------------------------------------- Envio de foto do produto
  // O arquivo vai no corpo da requisição (fetch com body = File); o servidor confere o tipo pelos
  // primeiros bytes, salva em img/enviadas/ e devolve o caminho, que entra no campo "Imagem principal".
  const LIMITE_FOTO = 3 * 1024 * 1024;
  $('#btn-enviar-foto').on('click', () => $('#p-enviar-foto').trigger('click'));
  $('#p-enviar-foto').on('change', function () {
    const arquivo = this.files[0];
    this.value = ''; // permite escolher o mesmo arquivo de novo
    if (!arquivo) return;
    const $status = $('#p-enviar-status');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(arquivo.type)) return $status.text('Escolha uma foto JPG, PNG ou WebP.').addClass('text-danger');
    if (arquivo.size > LIMITE_FOTO) return $status.text('A foto passa de 3 MB. Escolha um arquivo menor.').addClass('text-danger');
    const $botao = $('#btn-enviar-foto').prop('disabled', true);
    $status.removeClass('text-danger').text(`Enviando ${arquivo.name}...`);
    fetch('/api/admin/imagens', {
      method: 'POST',
      headers: { 'Content-Type': arquivo.type, 'X-Nome-Arquivo': encodeURIComponent(arquivo.name) },
      body: arquivo
    })
      .then(r => r.json().then(j => (r.ok ? j : Promise.reject(j))))
      .then(r => {
        $('#p-imagem').val(r.caminho).trigger('input'); // atualiza a prévia
        $status.text(`Foto enviada: ${r.caminho}`);
        carregarImagens(); // a foto nova passa a aparecer na lista de imagens do site
      })
      .catch(err => $status.text((err && err.erro) || 'Não foi possível enviar a foto.').addClass('text-danger'))
      .finally(() => $botao.prop('disabled', false));
  });

  // ---------------------------------------------------------------- Categorias (CRUD completo)
  let listaCategorias = [];
  const modalCategoria = new bootstrap.Modal('#modal-categoria');
  let categoriaEditando = null;

  // READ: busca as categorias e monta a tabela (dados escapados por esc()).
  function carregarCategorias() {
    return api('GET', '/api/admin/categorias').then(lista => {
      listaCategorias = lista;
      $('#tabela-categorias').html(lista.map((c, i) => `
        <tr data-linha="${c.id}">
          <td class="text-nowrap">
            <span class="d-inline-block text-secondary" style="width:1.5rem">${i + 1}</span>
            <button class="btn btn-sm btn-light" data-mover-categoria="${c.id}" data-direcao="-1" ${i === 0 ? 'disabled' : ''} aria-label="Subir ${esc(c.nome)} no menu"><i class="bi bi-arrow-up"></i></button>
            <button class="btn btn-sm btn-light" data-mover-categoria="${c.id}" data-direcao="1" ${i === lista.length - 1 ? 'disabled' : ''} aria-label="Descer ${esc(c.nome)} no menu"><i class="bi bi-arrow-down"></i></button>
          </td>
          <td><i class="bi ${esc(c.icone || 'bi-tag')} me-2 text-rs" aria-hidden="true"></i><strong>${esc(c.nome)}</strong></td>
          <td class="small"><a href="produtos.html?categoria=${encodeURIComponent(c.slug)}" target="_blank" rel="noopener">${esc(c.slug)}</a></td>
          <td class="small">${Number(c.produtos)} ${Number(c.produtos) === 1 ? 'produto' : 'produtos'}${Number(c.produtos) !== Number(c.ativos) ? ` <span class="text-secondary">(${Number(c.ativos)} ativos)</span>` : ''}</td>
          <td class="text-end text-nowrap">
            <button class="btn btn-sm btn-light" data-editar-categoria="${c.id}" aria-label="Editar categoria ${esc(c.nome)}"><i class="bi bi-pencil"></i></button>
            <button class="btn btn-sm btn-light text-danger" data-excluir-categoria="${c.id}" aria-label="Excluir categoria ${esc(c.nome)}"><i class="bi bi-trash3"></i></button>
          </td>
        </tr>`).join('') || '<tr><td colspan="5" class="text-secondary">Nenhuma categoria cadastrada.</td></tr>');
    }).catch(err => $('#tabela-categorias').html(erroTabela(5)(err)));
  }

  // Setas da coluna "Ordem": troca a categoria de lugar com a vizinha e grava a lista inteira de uma vez.
  // A ordem vale para o menu "Produtos", os filtros da loja e as listas do painel.
  $('#tabela-categorias').on('click', '[data-mover-categoria]', function () {
    const id = $(this).data('moverCategoria');
    const ids = listaCategorias.map(c => c.id);
    const de = ids.indexOf(id);
    const para = de + Number($(this).data('direcao'));
    if (de < 0 || para < 0 || para >= ids.length) return;
    [ids[de], ids[para]] = [ids[para], ids[de]];
    $('#tabela-categorias [data-mover-categoria]').prop('disabled', true);
    api('PUT', '/api/admin/categorias/ordem', { ids })
      .then(() => carregarCategorias())
      .then(() => {
        atualizarSelectsCategorias();
        // Devolve o foco à seta da categoria movida, para quem usa o teclado continuar movendo.
        const $btn = $(`#tabela-categorias [data-mover-categoria="${id}"][data-direcao="${$(this).data('direcao')}"]`);
        ($btn.is(':disabled') ? $(`#tabela-categorias [data-mover-categoria="${id}"]:not(:disabled)`) : $btn).first().trigger('focus');
      })
      .catch(err => { aviso(err.erro, 'erro'); carregarCategorias(); });
  });

  // Mantém as listas de categorias do painel (cadastro de produto, filtros, cupons e campanhas) em dia.
  function atualizarSelectsCategorias() {
    return api('GET', '/api/categorias').then(c => {
      categorias = c;
      const opcoes = c.map(x => `<option value="${x.id}">${esc(x.nome)}</option>`).join('');
      $('#p-categoria').html(opcoes);
      $('#filtro-cat-admin').find('option:not(:first)').remove().end().append(c.map(x => `<option value="${esc(x.slug)}">${esc(x.nome)}</option>`).join(''));
      $('#c-categoria, #ca-categoria, #rp-categoria').each(function () { $(this).find('option:not(:first)').remove().end().append(opcoes); });
    });
  }

  // Mesma regra do servidor (gerarSlug): sem acentos, minúsculas e hífen no lugar de espaços e símbolos.
  const gerarSlug = t => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const slugPrevia = () => $('#cat-slug-previa').text(gerarSlug($('#cat-slug').val() || $('#cat-nome').val()) || '...');
  $('#cat-nome, #cat-slug').on('input', slugPrevia);
  $('#cat-icone').on('change', function () { $('#cat-icone-previa').attr('class', `bi ${this.value}`); });

  function abrirCategoria(c) {
    categoriaEditando = c ? c.id : null;
    const $f = $('#form-categoria');
    $f[0].reset();
    limparErros($f);
    $('#titulo-modal-categoria').text(c ? 'Editar categoria' : 'Nova categoria');
    if (c) {
      $('#cat-nome').val(c.nome); $('#cat-slug').val(c.slug);
      $('#cat-icone').val($(`#cat-icone option[value="${c.icone}"]`).length ? c.icone : 'bi-tag');
      $('#cat-imagem').val(c.imagem || '');
    }
    $('#cat-icone').trigger('change');
    slugPrevia();
    modalCategoria.show();
  }
  $('#nova-categoria').on('click', () => abrirCategoria(null));
  $('#tabela-categorias').on('click', '[data-editar-categoria]', function () {
    abrirCategoria(listaCategorias.find(c => c.id === $(this).data('editarCategoria')));
  });

  // DELETE: o servidor recusa (409) categorias que ainda têm produtos e explica o motivo.
  $('#tabela-categorias').on('click', '[data-excluir-categoria]', async function () {
    const c = listaCategorias.find(x => x.id === $(this).data('excluirCategoria'));
    if (!(await RS.confirmar({ titulo: 'Excluir categoria?', mensagem: `A categoria "${c.nome}" será excluída. Só é possível excluir categorias sem produtos.`, botao: 'Excluir' }))) return;
    api('DELETE', `/api/admin/categorias/${c.id}`)
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarCategorias(); atualizarSelectsCategorias(); })
      .catch(err => aviso(err.erro, 'erro'));
  });

  // CREATE (POST) ou UPDATE (PUT), conforme a categoria aberta no formulário.
  $('#form-categoria').on('submit', function (e) {
    e.preventDefault();
    const $f = $(this);
    limparErros($f);
    const d = {
      nome: $('#cat-nome').val().trim(), slug: $('#cat-slug').val().trim(),
      icone: $('#cat-icone').val(), imagem: $('#cat-imagem').val().trim()
    };
    // validação no navegador (o servidor valida de novo)
    if (d.nome.length < 2) return mostrarErros($f, { nome: 'Informe o nome da categoria.' });
    const req = categoriaEditando ? api('PUT', `/api/admin/categorias/${categoriaEditando}`, d) : api('POST', '/api/admin/categorias', d);
    req.then(r => {
      aviso(r.mensagem, 'sucesso');
      modalCategoria.hide();
      const id = r.id || categoriaEditando;
      carregarCategorias().then(() => destacarLinha('#tabela-categorias', id));
      atualizarSelectsCategorias();
    }).catch(err => (Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')));
  });

  // ------------------------------------------------------------------ Cupons
  let cupons = [];
  const modalCupom = new bootstrap.Modal('#modal-cupom');
  let cupomEditando = null;

  // Resumo legível do desconto e das regras de cada cupom
  function descontoCupom(c) {
    if (c.tipo === 'percentual') return `${Number(c.valor)}%${c.categoria_nome ? ` em ${esc(c.categoria_nome)}` : ''}`;
    if (c.tipo === 'valor') return `${moeda(c.valor)}${c.categoria_nome ? ` em ${esc(c.categoria_nome)}` : ''}`;
    return 'Frete grátis';
  }
  function regrasCupom(c) {
    const regras = [];
    if (Number(c.pedido_minimo) > 0) regras.push(`Mínimo ${moeda(c.pedido_minimo)}`);
    if (c.limite_cliente) regras.push(`${c.limite_cliente}x por cliente`);
    if (c.limite_total) regras.push(`${c.limite_total} usos no total`);
    if (c.exige_newsletter) regras.push('Só newsletter');
    return regras.join('<br>') || '<span class="text-secondary">Sem regras extras</span>';
  }
  function validadeCupom(c) {
    const agora = new Date();
    const situacao = c.fim && new Date(c.fim) < agora ? ' <span class="badge text-bg-secondary">Expirado</span>'
      : c.inicio && new Date(c.inicio) > agora ? ' <span class="badge text-bg-info">Agendado</span>' : '';
    if (!c.inicio && !c.fim) return `Sem prazo${situacao}`;
    return `${c.inicio ? dataHora(c.inicio) : '…'}<br>até ${c.fim ? dataHora(c.fim) : '…'}${situacao}`;
  }

  function carregarCupons() {
    $('#tabela-cupons').html('<tr><td colspan="7"><div class="rs-esqueleto" style="height:80px"></div></td></tr>');
    api('GET', '/api/admin/cupons').then(lista => {
      cupons = lista;
      $('#tabela-cupons').html(lista.map(c => `
        <tr class="${c.ativo ? '' : 'inativo'}">
          <td><strong>${esc(c.codigo)}</strong>${c.observacao ? `<br><small class="text-secondary">${esc(c.observacao)}</small>` : ''}</td>
          <td class="text-nowrap">${descontoCupom(c)}</td>
          <td class="small">${regrasCupom(c)}</td>
          <td class="small">${validadeCupom(c)}</td>
          <td class="small text-nowrap">${c.usos}${c.limite_total ? ` / ${c.limite_total}` : ''}<br><span class="text-secondary">${moeda(c.total_desconto)} em descontos</span></td>
          <td><div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" data-ativar-cupom="${c.id}" ${c.ativo ? 'checked' : ''} aria-label="Cupom ${esc(c.codigo)} ativo"></div></td>
          <td class="text-end text-nowrap">
            <button class="btn btn-sm btn-light" data-editar-cupom="${c.id}" title="Editar" aria-label="Editar cupom ${esc(c.codigo)}"><i class="bi bi-pencil"></i></button>
            <button class="btn btn-sm btn-light text-danger" data-excluir-cupom="${c.id}" title="Excluir" aria-label="Excluir cupom ${esc(c.codigo)}"><i class="bi bi-trash3"></i></button>
          </td>
        </tr>`).join('') || '<tr><td colspan="7" class="text-secondary">Nenhum cupom cadastrado.</td></tr>');
    }).catch(err => $('#tabela-cupons').html(erroTabela(7)(err)));
  }

  // O campo de valor não se aplica ao frete grátis; o rótulo indica % ou R$.
  function alternarTipoCupom() {
    const tipo = $('#c-tipo').val();
    $('#campo-valor-cupom').prop('hidden', tipo === 'frete_gratis');
    $('#campo-valor-cupom label').text(tipo === 'percentual' ? 'Percentual (%) *' : 'Valor (R$) *');
  }
  $('#c-tipo').on('change', alternarTipoCupom);

  function abrirCupom(c) {
    cupomEditando = c ? c.id : null;
    const $f = $('#form-cupom');
    $f[0].reset();
    limparErros($f);
    $('#titulo-modal-cupom').text(c ? `Editar cupom ${c.codigo}` : 'Novo cupom');
    if (c) {
      $('#c-codigo').val(c.codigo); $('#c-tipo').val(c.tipo); $('#c-valor').val(c.tipo === 'frete_gratis' ? '' : Number(c.valor));
      $('#c-minimo').val(Number(c.pedido_minimo) || ''); $('#c-categoria').val(c.categoria_id || '');
      $('#c-inicio').val(paraDatetimeLocal(c.inicio)); $('#c-fim').val(paraDatetimeLocal(c.fim));
      $('#c-limite-total').val(c.limite_total || ''); $('#c-limite-cliente').val(c.limite_cliente || '');
      $('#c-observacao').val(c.observacao || ''); $('#c-newsletter').prop('checked', !!c.exige_newsletter); $('#c-ativo').prop('checked', !!c.ativo);
    }
    alternarTipoCupom();
    modalCupom.show();
  }
  $('#novo-cupom').on('click', () => abrirCupom(null));
  $('#tabela-cupons').on('click', '[data-editar-cupom]', function () { abrirCupom(cupons.find(c => c.id === $(this).data('editarCupom'))); });

  $('#tabela-cupons').on('change', '[data-ativar-cupom]', function () {
    api('PATCH', `/api/admin/cupons/${$(this).data('ativarCupom')}`, { ativo: this.checked })
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarCupons(); })
      .catch(err => aviso(err.erro, 'erro'));
  });

  $('#tabela-cupons').on('click', '[data-excluir-cupom]', async function () {
    const c = cupons.find(x => x.id === $(this).data('excluirCupom'));
    if (!(await RS.confirmar({ titulo: 'Excluir cupom?', mensagem: `O cupom ${c.codigo} será excluído. Se ele já foi usado, será apenas desativado.`, botao: 'Excluir' }))) return;
    api('DELETE', `/api/admin/cupons/${c.id}`).then(r => { aviso(r.mensagem, 'sucesso'); carregarCupons(); }).catch(err => aviso(err.erro, 'erro'));
  });

  $('#form-cupom').on('submit', function (e) {
    e.preventDefault();
    const $f = $(this);
    limparErros($f);
    const local = v => (v ? new Date(v).toISOString() : '');
    const d = {
      codigo: $('#c-codigo').val().trim().toUpperCase(), tipo: $('#c-tipo').val(), valor: $('#c-valor').val(),
      pedidoMinimo: $('#c-minimo').val(), categoriaId: $('#c-categoria').val(),
      inicio: local($('#c-inicio').val()), fim: local($('#c-fim').val()),
      limiteTotal: $('#c-limite-total').val(), limiteCliente: $('#c-limite-cliente').val(),
      observacao: $('#c-observacao').val().trim(), exigeNewsletter: $('#c-newsletter').is(':checked'), ativo: $('#c-ativo').is(':checked')
    };
    // validação no navegador (o servidor valida de novo)
    const erros = {};
    if (!/^[A-Z0-9_-]{3,20}$/.test(d.codigo)) erros.codigo = 'Use de 3 a 20 letras, números, - ou _.';
    if (d.tipo !== 'frete_gratis' && !(Number(d.valor) > 0)) erros.valor = 'Informe o valor do desconto.';
    if (d.tipo === 'percentual' && Number(d.valor) > 100) erros.valor = 'O percentual vai até 100.';
    if (d.inicio && d.fim && new Date(d.fim) <= new Date(d.inicio)) erros.fim = 'O fim deve ser depois do início.';
    if (Object.keys(erros).length) return mostrarErros($f, erros);

    const req = cupomEditando ? api('PUT', `/api/admin/cupons/${cupomEditando}`, d) : api('POST', '/api/admin/cupons', d);
    req.then(r => { aviso(r.mensagem, 'sucesso'); modalCupom.hide(); carregarCupons(); })
      .catch(err => (Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')));
  });

  // ------------------------------------------------------------------ Promoções
  // Cada tabela (campanhas, regras e kits) usa o mesmo fluxo: listar, abrir o modal, salvar, ativar e excluir.
  const promo = { campanhas: [], regras: [], kits: [], produtosLista: [] };
  const modalCampanha = new bootstrap.Modal('#modal-campanha');
  const modalRegra = new bootstrap.Modal('#modal-regra');
  const modalKit = new bootstrap.Modal('#modal-kit');
  let editandoPromo = { campanha: null, regra: null, kit: null };
  const chaveAtivo = (rota, id, ativo, rotulo) => `<div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" data-ativar-promo="${rota}/${id}" ${ativo ? 'checked' : ''} aria-label="${esc(rotulo)} ativo"></div>`;
  const acoes = (tipo, id, rotulo) => `<td class="text-end text-nowrap">
      <button class="btn btn-sm btn-light" data-editar-promo="${tipo}" data-id="${id}" aria-label="Editar ${esc(rotulo)}"><i class="bi bi-pencil"></i></button>
      <button class="btn btn-sm btn-light text-danger" data-excluir-promo="${tipo}" data-id="${id}" aria-label="Excluir ${esc(rotulo)}"><i class="bi bi-trash3"></i></button></td>`;
  const ROTAS_PROMO = { campanha: 'campanhas', regra: 'regras-progressivas', kit: 'kits', banner: 'banners' };

  function carregarPromocoes() {
    api('GET', '/api/admin/campanhas').then(lista => {
      promo.campanhas = lista;
      const agora = new Date();
      $('#tabela-campanhas').html(lista.map(c => `
        <tr class="${c.ativo ? '' : 'inativo'}">
          <td><strong>${esc(c.nome)}</strong>${c.selo ? ` <span class="rs-selo rs-selo-campanha d-inline-block">${esc(c.selo)}</span>` : ''}<br><small class="text-secondary">${esc(c.slug)}</small></td>
          <td class="small">${c.alvo === 'todos' ? 'Toda a loja' : c.alvo === 'categoria' ? esc(c.categoria_nome || '–') : `Banda: ${esc(c.banda)}`}</td>
          <td>${Number(c.percentual)}%</td>
          <td class="small">${dataHora(c.inicio)}<br>até ${dataHora(c.fim)}</td>
          <td>${c.valendo ? '<span class="rs-situacao rs-situacao-aprovado">Valendo agora</span>' : new Date(c.inicio) > agora ? '<span class="rs-situacao rs-situacao-pendente">Agendada</span>' : '<span class="rs-situacao rs-situacao-expirado">Encerrada ou inativa</span>'}</td>
          <td>${chaveAtivo('campanhas', c.id, c.ativo, c.nome)}</td>
          ${acoes('campanha', c.id, c.nome)}
        </tr>`).join('') || '<tr><td colspan="7" class="text-secondary">Nenhuma campanha.</td></tr>');
    }).catch(err => $('#tabela-campanhas').html(erroTabela(7)(err)));

    api('GET', '/api/admin/regras-progressivas').then(lista => {
      promo.regras = lista;
      $('#tabela-regras').html(lista.map(r => `
        <tr class="${r.ativo ? '' : 'inativo'}">
          <td><strong>${esc(r.nome)}</strong></td>
          <td class="small">${r.categoria_nome ? esc(r.categoria_nome) : 'Todos os produtos'}</td>
          <td>${r.quantidade_minima} unidades</td>
          <td>${Number(r.percentual)}%</td>
          <td>${chaveAtivo('regras-progressivas', r.id, r.ativo, r.nome)}</td>
          ${acoes('regra', r.id, r.nome)}
        </tr>`).join('') || '<tr><td colspan="6" class="text-secondary">Nenhuma regra.</td></tr>');
    }).catch(err => $('#tabela-regras').html(erroTabela(6)(err)));

    api('GET', '/api/admin/kits').then(lista => {
      promo.kits = lista;
      $('#tabela-kits').html(lista.map(k => {
        const separados = k.itens.reduce((s, i) => s + Number(i.preco) * i.quantidade, 0);
        return `
        <tr class="${k.ativo ? '' : 'inativo'}">
          <td><strong>${esc(k.nome)}</strong>${k.tipo === 'visual' ? ' <span class="badge text-bg-dark">Compre o visual</span>' : ''}<br><small class="text-secondary">${esc(k.descricao || '')}</small></td>
          <td class="small">${k.itens.map(i => `${i.quantidade > 1 ? `${i.quantidade}x ` : ''}${esc(i.nome)}${i.ativo ? '' : ' <em>(inativo)</em>'}`).join('<br>')}</td>
          <td class="text-nowrap">${moeda(k.preco)}<br><small class="text-secondary">separados ${moeda(separados)}</small></td>
          <td>${chaveAtivo('kits', k.id, k.ativo, k.nome)}</td>
          ${acoes('kit', k.id, k.nome)}
        </tr>`;
      }).join('') || '<tr><td colspan="5" class="text-secondary">Nenhum kit.</td></tr>');
    }).catch(err => $('#tabela-kits').html(erroTabela(5)(err)));

    // Lista de produtos para montar kits (vem da tabela do painel)
    if (!promo.produtosLista.length) api('GET', '/api/admin/produtos').then(l => { promo.produtosLista = l.filter(p => p.ativo); });
  }

  $('[data-painel="promocoes"]').on('change', '[data-ativar-promo]', function () {
    api('PATCH', `/api/admin/${$(this).data('ativarPromo')}`, { ativo: this.checked })
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarPromocoes(); }).catch(err => aviso(err.erro, 'erro'));
  });
  $('[data-painel="promocoes"]').on('click', '[data-excluir-promo]', async function () {
    if (!(await RS.confirmar({ titulo: 'Excluir cadastro?', mensagem: 'Pedidos já feitos não mudam.', botao: 'Excluir' }))) return;
    api('DELETE', `/api/admin/${ROTAS_PROMO[$(this).data('excluirPromo')]}/${$(this).data('id')}`)
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarPromocoes(); }).catch(err => aviso(err.erro, 'erro'));
  });

  // Campanha: campos de categoria e banda só aparecem para o alvo escolhido.
  function alternarAlvo() {
    const alvo = $('#ca-alvo').val();
    $('#ca-categoria').closest('div[class^="col"]').prop('hidden', alvo !== 'categoria');
    $('#ca-banda').closest('div[class^="col"]').prop('hidden', alvo !== 'banda');
  }
  $('#ca-alvo').on('change', alternarAlvo);

  // Kit: uma linha por produto (seleção e quantidade) e a soma dos preços normais como referência.
  function linhaKit(item = {}) {
    const opcoes = promo.produtosLista.map(p => `<option value="${p.id}" data-preco="${p.preco}"${p.id === item.produto_id ? ' selected' : ''}>${esc(p.nome)} (${moeda(p.preco)})${p.temTamanhos ? ' – com tamanhos' : ''}</option>`).join('');
    return `<div class="d-flex gap-2 rs-kit-linha">
      <label class="visually-hidden">Produto</label><select class="form-select form-select-sm" data-kit-produto><option value="">Escolha o produto</option>${opcoes}</select>
      <label class="visually-hidden">Quantidade</label><input class="form-control form-control-sm" style="width:80px" type="number" min="1" max="10" value="${item.quantidade || 1}" data-kit-qtd>
      <button type="button" class="btn btn-sm btn-light text-danger" data-kit-remover aria-label="Remover produto do kit"><i class="bi bi-x-lg"></i></button>
    </div>`;
  }
  function somaKit() {
    const total = $('#kt-itens .rs-kit-linha').toArray().reduce((s, l) => {
      const preco = Number($(l).find('[data-kit-produto] option:selected').data('preco')) || 0;
      return s + preco * (Number($(l).find('[data-kit-qtd]').val()) || 0);
    }, 0);
    $('#kt-soma').text(total ? `Itens separados pelo preço normal: ${moeda(total)}. O kit precisa custar menos que isso.` : '');
  }
  $('#kt-mais').on('click', () => { $('#kt-itens').append(linhaKit()); somaKit(); });
  $('#kt-itens').on('click', '[data-kit-remover]', function () { $(this).closest('.rs-kit-linha').remove(); somaKit(); })
    .on('change input', 'select, input', somaKit);

  $('#nova-campanha, #nova-regra, #novo-kit').on('click', function () {
    abrirPromo({ 'nova-campanha': 'campanha', 'nova-regra': 'regra', 'novo-kit': 'kit' }[this.id], null);
  });
  $('[data-painel="promocoes"]').on('click', '[data-editar-promo]', function () {
    const tipo = $(this).data('editarPromo');
    const lista = { campanha: promo.campanhas, regra: promo.regras, kit: promo.kits }[tipo];
    abrirPromo(tipo, lista.find(x => x.id === $(this).data('id')));
  });

  function abrirPromo(tipo, d) {
    editandoPromo[tipo] = d ? d.id : null;
    const $f = $(`#form-modal-${tipo}`);
    $f[0].reset();
    limparErros($f);
    if (tipo === 'campanha') {
      if (d) {
        $('#ca-nome').val(d.nome); $('#ca-slug').val(d.slug); $('#ca-descricao').val(d.descricao || ''); $('#ca-alvo').val(d.alvo);
        $('#ca-categoria').val(d.categoria_id || ''); $('#ca-banda').val(d.banda || ''); $('#ca-percentual').val(Number(d.percentual));
        $('#ca-inicio').val(paraDatetimeLocal(d.inicio)); $('#ca-fim').val(paraDatetimeLocal(d.fim));
        $('#ca-selo').val(d.selo || ''); $('#ca-banner').val(d.banner || ''); $('#ca-ativo').prop('checked', !!d.ativo);
      }
      alternarAlvo();
      modalCampanha.show();
    } else if (tipo === 'regra') {
      if (d) {
        $('#rp-nome').val(d.nome); $('#rp-categoria').val(d.categoria_id || ''); $('#rp-quantidade').val(d.quantidade_minima);
        $('#rp-percentual').val(Number(d.percentual)); $('#rp-ativo').prop('checked', !!d.ativo);
      }
      modalRegra.show();
    } else {
      $('#kt-itens').html((d ? d.itens : [{}, {}]).map(linhaKit).join(''));
      if (d) { $('#kt-nome').val(d.nome); $('#kt-preco').val(d.preco); $('#kt-descricao').val(d.descricao || ''); $('#kt-ativo').prop('checked', !!d.ativo); $('#kt-tipo').val(d.tipo || 'kit'); $('#kt-imagem').val(d.imagem || ''); }
      somaKit();
      modalKit.show();
    }
  }

  // O servidor valida tudo de novo (percentuais, datas, itens e preço do kit).
  function salvarPromo(tipo, dados, modal) {
    const $f = $(`#form-modal-${tipo}`);
    limparErros($f);
    const rota = ROTAS_PROMO[tipo];
    const req = editandoPromo[tipo] ? api('PUT', `/api/admin/${rota}/${editandoPromo[tipo]}`, dados) : api('POST', `/api/admin/${rota}`, dados);
    req.then(r => { aviso(r.mensagem, 'sucesso'); modal.hide(); carregarPromocoes(); })
      .catch(err => (Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')));
  }
  const iso = v => (v ? new Date(v).toISOString() : '');
  $('#form-modal-campanha').on('submit', e => {
    e.preventDefault();
    salvarPromo('campanha', {
      nome: $('#ca-nome').val().trim(), slug: $('#ca-slug').val().trim(), descricao: $('#ca-descricao').val().trim(),
      alvo: $('#ca-alvo').val(), categoriaId: $('#ca-categoria').val(), banda: $('#ca-banda').val().trim(),
      percentual: $('#ca-percentual').val(), inicio: iso($('#ca-inicio').val()), fim: iso($('#ca-fim').val()),
      selo: $('#ca-selo').val().trim(), banner: $('#ca-banner').val().trim(), ativo: $('#ca-ativo').is(':checked')
    }, modalCampanha);
  });
  $('#form-modal-regra').on('submit', e => {
    e.preventDefault();
    salvarPromo('regra', {
      nome: $('#rp-nome').val().trim(), categoriaId: $('#rp-categoria').val(), quantidadeMinima: $('#rp-quantidade').val(),
      percentual: $('#rp-percentual').val(), ativo: $('#rp-ativo').is(':checked')
    }, modalRegra);
  });
  $('#form-modal-kit').on('submit', e => {
    e.preventDefault();
    salvarPromo('kit', {
      nome: $('#kt-nome').val().trim(), preco: $('#kt-preco').val(), descricao: $('#kt-descricao').val().trim(), ativo: $('#kt-ativo').is(':checked'),
      tipo: $('#kt-tipo').val(), imagem: $('#kt-imagem').val().trim(),
      itens: $('#kt-itens .rs-kit-linha').toArray().map(l => ({ id: $(l).find('[data-kit-produto]').val(), quantidade: $(l).find('[data-kit-qtd]').val() }))
    }, modalKit);
  });

  // ------------------------------------------------------------------ Banners
  // Mesmo fluxo das promoções (rotas genéricas no servidor): listar, editar, ativar e excluir.
  const modalBanner = new bootstrap.Modal('#modal-banner');
  let banners = [];
  const DECORACOES = { nenhuma: '–', disco: 'Disco girando', oferta: 'Maior oferta', campanha: 'Contagem da campanha' };
  function carregarBanners() {
    api('GET', '/api/admin/campanhas').then(lista => {
      $('#bn-campanha').html('<option value="">Nenhuma</option>' + lista.map(c => `<option value="${c.id}">${esc(c.nome)}</option>`).join(''));
    });
    api('GET', '/api/admin/banners').then(lista => {
      banners = lista;
      $('#tabela-banners').html(lista.map(b => `
        <tr class="${b.ativo ? '' : 'inativo'}">
          <td>${b.ordem}</td>
          <td><div class="d-flex align-items-center gap-2"><img src="${esc(b.imagem)}" alt="" width="72" height="40" style="object-fit:cover;border-radius:6px">
            <div><strong>${esc(b.titulo.replace(/\*\*/g, ''))}</strong><br><small class="text-secondary">${esc(b.kicker || '')}${b.campanha_nome ? ` · campanha ${esc(b.campanha_nome)}` : ''}</small></div></div></td>
          <td class="small">${DECORACOES[b.decoracao]}</td>
          <td class="small">${!b.inicio && !b.fim ? 'Sempre' : `${b.inicio ? dataHora(b.inicio) : '…'}<br>até ${b.fim ? dataHora(b.fim) : '…'}`}</td>
          <td>${b.no_ar ? '<span class="rs-situacao rs-situacao-aprovado">No ar</span>' : '<span class="rs-situacao rs-situacao-pendente">Fora do ar</span>'}</td>
          <td>${chaveAtivo('banners', b.id, b.ativo, b.titulo)}</td>
          ${acoes('banner', b.id, b.titulo)}
        </tr>`).join('') || '<tr><td colspan="7" class="text-secondary">Nenhum banner: a página inicial mostra o banner padrão.</td></tr>');
    }).catch(err => $('#tabela-banners').html(erroTabela(7)(err)));
  }
  $('[data-painel="banners"]').on('change', '[data-ativar-promo]', function () {
    api('PATCH', `/api/admin/${$(this).data('ativarPromo')}`, { ativo: this.checked })
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarBanners(); }).catch(err => aviso(err.erro, 'erro'));
  });
  $('[data-painel="banners"]').on('click', '[data-excluir-promo]', async function () {
    if (!(await RS.confirmar({ titulo: 'Excluir banner?', mensagem: 'O banner sai do carrossel da página inicial.', botao: 'Excluir' }))) return;
    api('DELETE', `/api/admin/banners/${$(this).data('id')}`).then(r => { aviso(r.mensagem, 'sucesso'); carregarBanners(); }).catch(err => aviso(err.erro, 'erro'));
  });
  function abrirBanner(b) {
    editandoPromo.banner = b ? b.id : null;
    const $f = $('#form-modal-banner');
    $f[0].reset();
    limparErros($f);
    if (b) {
      $('#bn-kicker').val(b.kicker || ''); $('#bn-titulo').val(b.titulo); $('#bn-subtitulo').val(b.subtitulo || '');
      $('#bn-imagem').val(b.imagem); $('#bn-imagem-alt').val(b.imagem_alt || ''); $('#bn-imagem-lateral').val(b.imagem_lateral || '');
      $('#bn-cta-texto').val(b.cta_texto || ''); $('#bn-cta-link').val(b.cta_link || ''); $('#bn-cta2-texto').val(b.cta2_texto || ''); $('#bn-cta2-link').val(b.cta2_link || '');
      $('#bn-decoracao').val(b.decoracao); $('#bn-campanha').val(b.campanha_id || ''); $('#bn-ordem').val(b.ordem);
      $('#bn-inicio').val(paraDatetimeLocal(b.inicio)); $('#bn-fim').val(paraDatetimeLocal(b.fim)); $('#bn-ativo').prop('checked', !!b.ativo);
    } else {
      $('#bn-ordem').val(banners.length);
    }
    modalBanner.show();
  }
  $('#novo-banner').on('click', () => abrirBanner(null));
  $('[data-painel="banners"]').on('click', '[data-editar-promo]', function () { abrirBanner(banners.find(b => b.id === $(this).data('id'))); });
  $('#form-modal-banner').on('submit', e => {
    e.preventDefault();
    const $f = $('#form-modal-banner');
    limparErros($f);
    const iso2 = v => (v ? new Date(v).toISOString() : '');
    const dados = {
      kicker: $('#bn-kicker').val().trim(), titulo: $('#bn-titulo').val().trim(), subtitulo: $('#bn-subtitulo').val().trim(),
      imagem: $('#bn-imagem').val().trim(), imagemAlt: $('#bn-imagem-alt').val().trim(),
      imagemLateral: $('#bn-imagem-lateral').val().trim(),
      ctaTexto: $('#bn-cta-texto').val().trim(), ctaLink: $('#bn-cta-link').val().trim(),
      cta2Texto: $('#bn-cta2-texto').val().trim(), cta2Link: $('#bn-cta2-link').val().trim(),
      decoracao: $('#bn-decoracao').val(), campanhaId: $('#bn-campanha').val(), ordem: $('#bn-ordem').val(),
      inicio: iso2($('#bn-inicio').val()), fim: iso2($('#bn-fim').val()), ativo: $('#bn-ativo').is(':checked')
    };
    const req = editandoPromo.banner ? api('PUT', `/api/admin/banners/${editandoPromo.banner}`, dados) : api('POST', '/api/admin/banners', dados);
    req.then(r => { aviso(r.mensagem, 'sucesso'); modalBanner.hide(); carregarBanners(); })
      .catch(err => (Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')));
  });

  // ------------------------------------------------------------------ Anúncios
  let anuncios = [];
  const modalAnuncio = new bootstrap.Modal('#modal-anuncio');
  let anuncioEditando = null;
  // Mesma conversão da barra do site: texto escapado e **trecho** em negrito.
  const previaAnuncio = a => `<i class="bi bi-${esc(a.icone)}" aria-hidden="true"></i> ${esc(a.texto).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')}`;
  const periodo = a => (!a.inicio && !a.fim ? 'Sempre' : `${a.inicio ? dataHora(a.inicio) : '…'}<br>até ${a.fim ? dataHora(a.fim) : '…'}`);

  function carregarAnuncios() {
    api('GET', '/api/admin/anuncios').then(lista => {
      anuncios = lista;
      $('#tabela-anuncios').html(lista.map(a => `
        <tr class="${a.ativo ? '' : 'inativo'}">
          <td>${a.ordem}</td>
          <td><span class="rs-aviso d-inline-block rounded-3 px-3 py-1">${previaAnuncio(a)}</span></td>
          <td class="small">${a.link ? esc(a.link) : '<span class="text-secondary">–</span>'}</td>
          <td class="small">${periodo(a)}</td>
          <td><div class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" role="switch" data-ativar-anuncio="${a.id}" ${a.ativo ? 'checked' : ''} aria-label="Anúncio ${a.id} ativo"></div></td>
          <td class="text-end text-nowrap">
            <button class="btn btn-sm btn-light" data-editar-anuncio="${a.id}" aria-label="Editar anúncio ${a.id}"><i class="bi bi-pencil"></i></button>
            <button class="btn btn-sm btn-light text-danger" data-excluir-anuncio="${a.id}" aria-label="Excluir anúncio ${a.id}"><i class="bi bi-trash3"></i></button>
          </td>
        </tr>`).join('') || '<tr><td colspan="6" class="text-secondary">Nenhum anúncio cadastrado. A barra do topo fica oculta.</td></tr>');
    }).catch(err => $('#tabela-anuncios').html(erroTabela(6)(err)));
  }

  function atualizarPrevia() { $('#a-previa').html(previaAnuncio({ texto: $('#a-texto').val(), icone: $('#a-icone').val() })); }
  $('#a-texto, #a-icone').on('input change', atualizarPrevia);

  function abrirAnuncio(a) {
    anuncioEditando = a ? a.id : null;
    const $f = $('#form-anuncio');
    $f[0].reset();
    limparErros($f);
    $('#titulo-modal-anuncio').text(a ? 'Editar anúncio' : 'Novo anúncio');
    if (a) {
      $('#a-texto').val(a.texto); $('#a-link').val(a.link || ''); $('#a-icone').val(a.icone); $('#a-ordem').val(a.ordem);
      $('#a-inicio').val(paraDatetimeLocal(a.inicio)); $('#a-fim').val(paraDatetimeLocal(a.fim)); $('#a-ativo').prop('checked', !!a.ativo);
    } else {
      $('#a-ordem').val(anuncios.length + 1);
    }
    atualizarPrevia();
    modalAnuncio.show();
  }
  $('#novo-anuncio').on('click', () => abrirAnuncio(null));
  $('#tabela-anuncios').on('click', '[data-editar-anuncio]', function () { abrirAnuncio(anuncios.find(a => a.id === $(this).data('editarAnuncio'))); });
  $('#tabela-anuncios').on('change', '[data-ativar-anuncio]', function () {
    api('PATCH', `/api/admin/anuncios/${$(this).data('ativarAnuncio')}`, { ativo: this.checked })
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarAnuncios(); }).catch(err => aviso(err.erro, 'erro'));
  });
  $('#tabela-anuncios').on('click', '[data-excluir-anuncio]', async function () {
    if (!(await RS.confirmar({ titulo: 'Excluir anúncio?', mensagem: 'O anúncio sai da barra do topo da loja.', botao: 'Excluir' }))) return;
    api('DELETE', `/api/admin/anuncios/${$(this).data('excluirAnuncio')}`)
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarAnuncios(); }).catch(err => aviso(err.erro, 'erro'));
  });

  $('#form-anuncio').on('submit', function (e) {
    e.preventDefault();
    const $f = $(this);
    limparErros($f);
    const local = v => (v ? new Date(v).toISOString() : '');
    const d = {
      texto: $('#a-texto').val().trim(), link: $('#a-link').val().trim(), icone: $('#a-icone').val(),
      ordem: $('#a-ordem').val(), inicio: local($('#a-inicio').val()), fim: local($('#a-fim').val()), ativo: $('#a-ativo').is(':checked')
    };
    // validação no navegador (o servidor valida de novo, inclusive o link)
    const erros = {};
    if (d.texto.length < 5) erros.texto = 'Escreva o texto do anúncio.';
    if (d.inicio && d.fim && new Date(d.fim) <= new Date(d.inicio)) erros.fim = 'O fim deve ser depois do início.';
    if (Object.keys(erros).length) return mostrarErros($f, erros);
    const req = anuncioEditando ? api('PUT', `/api/admin/anuncios/${anuncioEditando}`, d) : api('POST', '/api/admin/anuncios', d);
    req.then(r => { aviso(r.mensagem, 'sucesso'); modalAnuncio.hide(); carregarAnuncios(); })
      .catch(err => (Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')));
  });

  // ------------------------------------------------------------------ Avise-me
  function situacaoAviso(a) {
    if (a.notificado_em) return `<span class="rs-situacao rs-situacao-aprovado">Avisado em ${data(a.notificado_em)}</span>`;
    return a.estoque_atual > 0
      ? `<span class="rs-situacao rs-situacao-pendente">Pode avisar (${a.estoque_atual} em estoque)</span>`
      : '<span class="rs-situacao rs-situacao-expirado">Aguardando estoque</span>';
  }
  function carregarAviseMe() {
    api('GET', '/api/admin/avise-me').then(lista => {
      const prontos = lista.filter(a => !a.notificado_em && a.estoque_atual > 0).length;
      $('#badge-avise').text(prontos).prop('hidden', !prontos);
      $('#tabela-avise').html(lista.map(a => `
        <tr class="${a.notificado_em ? 'inativo' : ''}">
          <td><div class="d-flex align-items-center gap-2"><img src="${esc(a.imagem)}" alt="" width="40" height="40"><a href="produto.html?slug=${encodeURIComponent(a.slug)}" target="_blank">${esc(a.nome)}</a></div></td>
          <td>${a.tamanho ? esc(a.tamanho) : '–'}</td>
          <td class="small"><a href="mailto:${esc(a.email)}">${esc(a.email)}</a></td>
          <td class="small">${dataHora(a.criado_em)}</td>
          <td>${situacaoAviso(a)}</td>
          <td class="text-end text-nowrap">
            <button class="btn btn-sm btn-light" data-avisado="${a.id}" data-valor="${a.notificado_em ? 0 : 1}" aria-label="${a.notificado_em ? 'Voltar para pendente' : 'Marcar como avisado'}: ${esc(a.email)}"><i class="bi ${a.notificado_em ? 'bi-arrow-counterclockwise' : 'bi-envelope-check'}"></i></button>
            <button class="btn btn-sm btn-light text-danger" data-excluir-aviso="${a.id}" aria-label="Excluir pedido de ${esc(a.email)}"><i class="bi bi-trash3"></i></button>
          </td>
        </tr>`).join('') || '<tr><td colspan="6" class="text-secondary">Nenhum pedido de aviso.</td></tr>');
    }).catch(err => $('#tabela-avise').html(erroTabela(6)(err)));
  }
  $('#tabela-avise').on('click', '[data-avisado]', function () {
    api('PATCH', `/api/admin/avise-me/${$(this).data('avisado')}`, { notificado: Number($(this).data('valor')) === 1 })
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarAviseMe(); }).catch(err => aviso(err.erro, 'erro'));
  });
  $('#tabela-avise').on('click', '[data-excluir-aviso]', async function () {
    if (!(await RS.confirmar({ titulo: 'Excluir pedido de aviso?', mensagem: 'O cliente não será mais avisado quando o produto voltar.', botao: 'Excluir' }))) return;
    api('DELETE', `/api/admin/avise-me/${$(this).data('excluirAviso')}`)
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarAviseMe(); }).catch(err => aviso(err.erro, 'erro'));
  });

  // ------------------------------------------------------------------ Pedidos
  function carregarPedidos() {
    $('#tabela-pedidos').html('<tr><td colspan="7"><div class="rs-esqueleto" style="height:80px"></div></td></tr>');
    // Filtro, busca e página vão para o servidor, que devolve só os pedidos da página.
    const filtros = { pagina: paginaDe.pedidos || 1 };
    const status = $('#filtro-status').val();
    const busca = $('#busca-pedidos').val().trim();
    if (status) filtros.status = status;
    if (busca) filtros.busca = busca;
    api('GET', '/api/admin/pedidos', filtros).then(r => {
      const lista = r.pedidos;
      pedidos = lista;
      paginaDe.pedidos = r.pagina;
      desenharPaginacao('pedidos', r.pagina, r.paginas, r.total);
      $('#tabela-pedidos').html(lista.map(p => `
        <tr>
          <td><strong>${num(p.id)}</strong></td>
          <td>${esc(p.nome_cliente)}<br><small class="text-secondary">${esc(p.email)}</small></td>
          <td class="small">${dataHora(p.criado_em)}</td>
          <td class="small">${p.itens.reduce((s, i) => s + i.quantidade, 0)} item(ns)</td>
          <td class="text-nowrap fw-semibold">${moeda(p.total)}</td>
          <td>${p.status === 'cancelado' ? statusBadge('cancelado') : `<label class="visually-hidden" for="st-${p.id}">Status do pedido ${num(p.id)}</label>
            <select class="form-select form-select-sm" id="st-${p.id}" data-status="${p.id}" style="min-width:150px">
              ${STATUS.map(([v, n]) => `<option value="${v}" ${v === p.status ? 'selected' : ''}>${n}</option>`).join('')}
            </select>`}
            <span class="rs-situacao rs-situacao-${esc(p.situacao_pagamento)} mt-1">${SITUACOES[p.situacao_pagamento] || ''}</span></td>
          <td class="text-end"><button class="btn btn-sm btn-light" data-ver-pedido="${p.id}" aria-label="Ver detalhes do pedido ${num(p.id)}"><i class="bi bi-eye"></i></button></td>
        </tr>`).join('') || '<tr><td colspan="7" class="text-secondary">Nenhum pedido encontrado.</td></tr>');
    }).catch(err => $('#tabela-pedidos').html(erroTabela(7)(err)));
    api('GET', '/api/admin/resumo').then(atualizarBadges).catch(() => {});
  }
  redesenhar.pedidos = carregarPedidos;
  $('#filtro-status').on('change', filtrar('pedidos'));
  // A busca espera a pessoa parar de digitar (350 ms) para não consultar o servidor a cada letra.
  let esperaBuscaPedidos;
  $('#busca-pedidos').on('input', () => { clearTimeout(esperaBuscaPedidos); esperaBuscaPedidos = setTimeout(filtrar('pedidos'), 350); });

  $('#tabela-pedidos').on('change', '[data-status]', function () {
    const id = $(this).data('status');
    const status = this.value;
    api('PATCH', `/api/admin/pedidos/${id}`, { status })
      .then(r => {
        aviso(r.mensagem, 'sucesso');
        // Mantém a lista em dia: a janela do pedido decide por ela se ainda dá para editar ou cancelar.
        const p = pedidos.find(x => x.id === id);
        if (p) p.status = status;
        api('GET', '/api/admin/resumo').then(atualizarBadges);
      })
      .catch(err => aviso(err.erro, 'erro'));
  });

  const modalPedido = new bootstrap.Modal('#modal-pedido');
  // Mesma regra do servidor: entrega e cancelamento só mudam antes do envio.
  const PEDIDO_ALTERAVEL = ['recebido', 'em_separacao'];
  const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR',
    'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
  let pedidoAberto = null;
  $('#tabela-pedidos').on('click', '[data-ver-pedido]', function () {
    mostrarPedido(pedidos.find(x => x.id === $(this).data('verPedido')));
    modalPedido.show();
  });

  // Formulário de correção do endereço, aberto no lugar do quadro "Entrega".
  function formEntrega(p) {
    const campo = (col, id, rotulo, nome, valor, extra = '') =>
      `<div class="${col}"><label class="form-label small mb-1" for="${id}">${rotulo}</label><input class="form-control form-control-sm" id="${id}" name="${nome}" value="${esc(valor || '')}" ${extra}><div class="invalid-feedback"></div></div>`;
    return `
      <form id="form-entrega" class="bg-rs-cinza rounded-4 p-3 h-100" novalidate>
        <strong class="d-block mb-2">Corrigir entrega</strong>
        <div class="row g-2">
          ${campo('col-5', 'e-cep', 'CEP', 'cep', p.cep, 'data-mascara="cep" inputmode="numeric"')}
          ${campo('col-7', 'e-telefone', 'Telefone', 'telefone', p.telefone, 'type="tel" data-mascara="telefone"')}
          ${campo('col-9', 'e-endereco', 'Endereço', 'endereco', p.endereco)}
          ${campo('col-3', 'e-numero', 'Nº', 'numero', p.numero)}
          ${campo('col-12', 'e-complemento', 'Complemento', 'complemento', p.complemento)}
          ${campo('col-12', 'e-bairro', 'Bairro', 'bairro', p.bairro)}
          ${campo('col-8', 'e-cidade', 'Cidade', 'cidade', p.cidade)}
          <div class="col-4"><label class="form-label small mb-1" for="e-uf">UF</label><select class="form-select form-select-sm" id="e-uf" name="uf">${UFS.map(uf => `<option ${uf === p.uf ? 'selected' : ''}>${uf}</option>`).join('')}</select><div class="invalid-feedback"></div></div>
        </div>
        <p class="small text-secondary mt-2 mb-2">O frete já cobrado não muda.</p>
        <div class="d-flex gap-2"><button class="btn btn-sm btn-rs" type="submit">Salvar</button><button class="btn btn-sm btn-rs-sec" type="button" data-fechar-entrega>Cancelar</button></div>
      </form>`;
  }
  function quadroEntrega(p) {
    return `<div class="bg-rs-cinza rounded-4 p-3 h-100">
      <div class="d-flex justify-content-between align-items-start gap-2"><strong class="d-block mb-1">Entrega</strong>
        ${PEDIDO_ALTERAVEL.includes(p.status) ? '<button class="btn btn-sm btn-link p-0" type="button" data-editar-entrega><i class="bi bi-pencil me-1" aria-hidden="true"></i>Editar</button>' : ''}</div>
      ${esc(p.endereco)}, ${esc(p.numero)}${p.complemento ? ' – ' + esc(p.complemento) : ''}<br>${esc(p.bairro)} – ${esc(p.cidade)}/${esc(p.uf)}<br>CEP ${esc(p.cep)}</div>`;
  }
  $('#corpo-modal-pedido')
    .on('click', '[data-editar-entrega]', () => { $('#area-entrega').html(formEntrega(pedidoAberto)); $('#e-endereco').trigger('focus'); })
    .on('click', '[data-fechar-entrega]', () => $('#area-entrega').html(quadroEntrega(pedidoAberto)))
    .on('submit', '#form-entrega', function (e) {
      e.preventDefault();
      const $f = $(this);
      limparErros($f);
      const d = Object.fromEntries($f.serializeArray().map(c => [c.name, c.value.trim()]));
      const $btn = $f.find('[type=submit]').prop('disabled', true);
      api('PUT', `/api/admin/pedidos/${pedidoAberto.id}/entrega`, d)
        .then(r => {
          aviso(r.mensagem, 'sucesso');
          Object.assign(pedidoAberto, d, { uf: d.uf.toUpperCase(), complemento: d.complemento || null });
          $('#area-entrega').html(quadroEntrega(pedidoAberto));
          carregarPedidos();
        })
        .catch(err => (err.campos && Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')))
        .finally(() => $btn.prop('disabled', false));
    })
    .on('click', '[data-cancelar-pedido]', async () => {
      const p = pedidoAberto;
      const pago = p.situacao_pagamento === 'aprovado';
      const ok = await RS.confirmar({
        titulo: `Cancelar o pedido ${num(p.id)}?`,
        mensagem: `Os itens voltam ao estoque, o cupom é liberado e o cashback do pedido é desfeito.${pago ? ` O valor pago (${moeda(p.total)}) será estornado ao cliente.` : ''} Não dá para desfazer.`,
        botao: 'Cancelar pedido'
      });
      if (!ok) return;
      api('POST', `/api/admin/pedidos/${p.id}/cancelar`)
        .then(r => { aviso(r.mensagem, 'sucesso'); modalPedido.hide(); carregarPedidos(); })
        .catch(err => aviso(err.erro, 'erro'));
    });

  function mostrarPedido(p) {
    pedidoAberto = p;
    $('#titulo-modal-pedido').text(`Pedido ${num(p.id)}`);
    $('#corpo-modal-pedido').html(`
      <div class="row g-3 mb-3 small">
        <div class="col-md-6"><div class="bg-rs-cinza rounded-4 p-3 h-100"><strong class="d-block mb-1">Cliente</strong>${esc(p.nome_cliente)}<br>${esc(p.email)}<br>${esc(p.telefone)}</div></div>
        <div class="col-md-6" id="area-entrega">${quadroEntrega(p)}</div>
      </div>
      <table class="table rs-tabela">
        <thead><tr><th scope="col">Produto</th><th scope="col">Tam.</th><th scope="col">Qtd.</th><th scope="col" class="text-end">Preço</th><th scope="col" class="text-end">Total</th></tr></thead>
        <tbody>${p.itens.map(i => `<tr><td>${esc(i.nome_produto)}</td><td>${esc(i.tamanho || '–')}</td><td>${i.quantidade}</td><td class="text-end">${moeda(i.preco_unitario)}</td><td class="text-end">${moeda(i.preco_unitario * i.quantidade)}</td></tr>`).join('')}</tbody>
        <tfoot>
          <tr><td colspan="4" class="text-end">Subtotal</td><td class="text-end">${moeda(p.subtotal)}</td></tr>
          ${Number(p.desconto_promocoes) > 0 ? `<tr><td colspan="4" class="text-end">Promoções${p.promocoes ? ` (${esc(p.promocoes)})` : ''}</td><td class="text-end text-success">- ${moeda(p.desconto_promocoes)}</td></tr>` : ''}
          ${Number(p.desconto) > 0 ? `<tr><td colspan="4" class="text-end">Desconto (cupom ${esc(p.cupom)})</td><td class="text-end text-success">- ${moeda(p.desconto)}</td></tr>` : ''}
          ${Number(p.desconto_pagamento) > 0 ? `<tr><td colspan="4" class="text-end">Desconto Pix</td><td class="text-end text-success">- ${moeda(p.desconto_pagamento)}</td></tr>` : ''}
          <tr><td colspan="4" class="text-end">Frete</td><td class="text-end">${p.frete ? moeda(p.frete) : 'Grátis'}</td></tr>
          ${Number(p.juros) > 0 ? `<tr><td colspan="4" class="text-end">Juros (${p.parcelas}x)</td><td class="text-end">${moeda(p.juros)}</td></tr>` : ''}
          <tr><th colspan="4" class="text-end">Total</th><th class="text-end">${moeda(p.total)}</th></tr>
        </tfoot>
      </table>
      <h3 class="h6 mt-3">Linha do tempo</h3>
      ${RS.linhaDoTempoPedido(p)}
      <p class="small text-secondary mb-0">Pagamento: ${PAGAMENTOS[p.forma_pagamento]}${p.cartao_final ? ` (${esc(p.cartao_bandeira || '')} final ${esc(p.cartao_final)}, ${p.parcelas}x)` : ''}
        · ${SITUACOES[p.situacao_pagamento] || ''}${p.pagamento_expira_em && p.situacao_pagamento === 'pendente' ? ` até ${dataHora(p.pagamento_expira_em)}` : ''}
        · Realizado em ${dataHora(p.criado_em)} · Status: ${NOME_STATUS[p.status]}${p.cpf ? ` · CPF ${esc(p.cpf)}` : ''}</p>
      ${PEDIDO_ALTERAVEL.includes(p.status) ? `
      <div class="border-top mt-3 pt-3 d-flex justify-content-between align-items-center flex-wrap gap-2">
        <small class="text-secondary">O pedido ainda não foi enviado: dá para cancelar.</small>
        <button class="btn btn-sm btn-outline-danger" type="button" data-cancelar-pedido><i class="bi bi-x-circle me-1" aria-hidden="true"></i>Cancelar pedido</button>
      </div>` : ''}`);
  }

  // ------------------------------------------------------------------ Usuários
  let usuarios = [];
  let usuarioEditando = null;
  let meuId = null;
  RS.sessao().then(u => { meuId = u && u.id; });
  const modalUsuario = new bootstrap.Modal('#modal-usuario');

  // Mesmo formulário para criar e editar: na edição, a senha em branco mantém a atual.
  function abrirUsuario(u) {
    usuarioEditando = u ? u.id : null;
    const $f = $('#form-usuario');
    $f[0].reset();
    limparErros($f);
    $('#titulo-modal-usuario').text(u ? `Editar ${u.nome.split(' ')[0]}` : 'Novo usuário');
    $('#u-senha-rotulo').text(u ? 'Nova senha' : 'Senha *');
    $('#u-senha-ajuda').text(u ? 'Deixe em branco para manter a senha atual.' : 'Pelo menos 6 caracteres. Passe a senha ao usuário, que pode trocá-la em "Minha conta".');
    if (u) {
      $('#u-nome').val(u.nome); $('#u-email').val(u.email); $('#u-telefone').val(u.telefone || '');
      $('#u-cpf').val(u.cpf || ''); $('#u-perfil').val(u.perfil);
    }
    // O próprio administrador não pode se rebaixar a cliente (perderia o acesso ao painel).
    $('#u-perfil').prop('disabled', !!u && u.id === meuId);
    modalUsuario.show();
  }
  $('#novo-usuario').on('click', () => abrirUsuario(null));
  $('#modal-usuario').on('shown.bs.modal', () => $('#u-nome').trigger('focus'));

  $('#form-usuario').on('submit', function (e) {
    e.preventDefault();
    const $f = $(this);
    limparErros($f);
    const d = {
      nome: $('#u-nome').val().trim(), email: $('#u-email').val().trim().toLowerCase(), telefone: $('#u-telefone').val().trim(),
      cpf: $('#u-cpf').val().trim(), perfil: $('#u-perfil').val(), senha: $('#u-senha').val()
    };
    // validação no navegador (o servidor valida de novo)
    const erros = {};
    if (d.nome.length < 3) erros.nome = 'Informe o nome completo.';
    if (!RS.regex.email.test(d.email)) erros.email = 'Informe um e-mail válido.';
    if (d.telefone && !RS.regex.telefone.test(d.telefone)) erros.telefone = 'Informe um telefone com DDD.';
    if (d.cpf && !RS.cpfValido(d.cpf)) erros.cpf = 'Informe um CPF válido.';
    if ((!usuarioEditando || d.senha) && d.senha.length < 6) erros.senha = 'A senha deve ter pelo menos 6 caracteres.';
    if (Object.keys(erros).length) return mostrarErros($f, erros);
    const $btn = $f.find('[type=submit]').prop('disabled', true);
    const req = usuarioEditando ? api('PUT', `/api/admin/usuarios/${usuarioEditando}`, d) : api('POST', '/api/admin/usuarios', d);
    req.then(r => { aviso(r.mensagem, 'sucesso'); modalUsuario.hide(); carregarUsuarios(); })
      .catch(err => (err.campos && Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')))
      .finally(() => $btn.prop('disabled', false));
  });

  function carregarUsuarios() {
    api('GET', '/api/admin/usuarios').then(lista => { usuarios = lista; desenharUsuarios(); })
      .catch(err => $('#tabela-usuarios').html(erroTabela(7)(err)));
  }
  // Busca por nome ou e-mail, filtro de perfil e de situação, sobre a lista já carregada.
  function desenharUsuarios() {
    const busca = $('#busca-usuarios').val().trim().toLowerCase();
    const perfil = $('#filtro-perfil').val();
    const sit = $('#filtro-situacao-usuario').val();
    const lista = usuarios.filter(u =>
      (!busca || u.nome.toLowerCase().includes(busca) || u.email.includes(busca)) &&
      (!perfil || u.perfil === perfil) &&
      (!sit || (sit === 'ativo' && !u.bloqueado) || (sit === 'bloqueado' && u.bloqueado) ||
        (sit === 'compraram' && u.pedidos > 0) || (sit === 'nunca' && !u.pedidos)));
    $('#tabela-usuarios').html(paginar('usuarios', lista).map(u => `
      <tr>
        <td><div class="d-flex align-items-center gap-2"><span class="rs-avatar ${u.perfil === 'admin' ? 'bg-dark' : ''}">${esc(u.nome[0])}</span><div><strong>${esc(u.nome)}</strong>${u.perfil === 'admin' ? ' <span class="badge text-bg-dark">admin</span>' : ''}</div></div></td>
        <td class="small">${esc(u.email)}</td>
        <td class="small">${data(u.criado_em)}</td>
        <td>${u.pedidos}</td>
        <td class="text-nowrap">${moeda(u.totalGasto)}</td>
        <td>${u.bloqueado ? '<span class="badge text-bg-danger">Bloqueado</span>' : '<span class="badge text-bg-success">Ativo</span>'}</td>
        <td class="text-end text-nowrap"><button class="btn btn-sm btn-light me-1" data-editar-usuario="${u.id}" title="Editar" aria-label="Editar ${esc(u.nome)}"><i class="bi bi-pencil"></i></button>${u.perfil === 'admin' ? '' : `<button class="btn btn-sm ${u.bloqueado ? 'btn-outline-success' : 'btn-outline-danger'}" data-bloquear="${u.id}" data-valor="${u.bloqueado ? 0 : 1}">${u.bloqueado ? '<i class="bi bi-unlock me-1"></i>Desbloquear' : '<i class="bi bi-lock me-1"></i>Bloquear'}</button>
          <button class="btn btn-sm btn-light text-danger ms-1" data-excluir-usuario="${u.id}" data-nome="${esc(u.nome)}" data-pedidos="${u.pedidos}" aria-label="Excluir a conta de ${esc(u.nome)}"><i class="bi bi-trash3"></i></button>`}</td>
      </tr>`).join('') || '<tr><td colspan="7" class="text-secondary">Nenhum usuário encontrado.</td></tr>');
  }
  redesenhar.usuarios = desenharUsuarios;
  $('#busca-usuarios').on('input', filtrar('usuarios'));
  $('#filtro-perfil, #filtro-situacao-usuario').on('change', filtrar('usuarios'));
  $('#tabela-usuarios').on('click', '[data-editar-usuario]', function () {
    abrirUsuario(usuarios.find(u => u.id === $(this).data('editarUsuario')));
  });
  $('#tabela-usuarios').on('click', '[data-bloquear]', async function () {
    const bloquear = $(this).data('valor') === 1;
    if (bloquear && !(await RS.confirmar({ titulo: 'Bloquear conta?', mensagem: 'O cliente sai da conta na hora e não conseguirá entrar nem fazer pedidos até ser desbloqueado.', botao: 'Bloquear' }))) return;
    api('PATCH', `/api/admin/usuarios/${$(this).data('bloquear')}`, { bloqueado: bloquear })
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarUsuarios(); })
      .catch(err => aviso(err.erro, 'erro'));
  });
  // Quem já comprou não é apagado: o servidor bloqueia a conta para manter os pedidos (a janela avisa antes).
  $('#tabela-usuarios').on('click', '[data-excluir-usuario]', async function () {
    const $b = $(this);
    const comPedidos = Number($b.data('pedidos')) > 0;
    const ok = await RS.confirmar(comPedidos
      ? { titulo: 'Excluir conta?', mensagem: `${$b.data('nome')} já fez pedidos, então a conta não pode ser apagada: ela será bloqueada, e o histórico de vendas fica guardado.`, botao: 'Bloquear' }
      : { titulo: 'Excluir conta?', mensagem: `A conta de ${$b.data('nome')} será apagada, com endereços, carrinho, favoritos e avaliações. Não dá para desfazer.`, botao: 'Excluir' });
    if (!ok) return;
    api('DELETE', `/api/admin/usuarios/${$b.data('excluirUsuario')}`)
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarUsuarios(); })
      .catch(err => aviso(err.erro, 'erro'));
  });

  // ------------------------------------------------------------------ Avaliações
  let avaliacoesAdmin = [];
  function carregarAvaliacoes() {
    api('GET', '/api/admin/avaliacoes').then(lista => {
      avaliacoesAdmin = lista;
      podarSelecao('avaliacoes', lista);
      desenharAvaliacoesAdmin();
    }).catch(err => $('#tabela-avaliacoes').html(erroTabela(7)(err)));
  }
  // Busca no produto, no cliente ou no comentário; filtros de nota e de visibilidade.
  function desenharAvaliacoesAdmin() {
    const busca = $('#busca-avaliacoes').val().trim().toLowerCase();
    const nota = Number($('#filtro-nota').val());
    const vis = $('#filtro-visivel').val();
    const lista = avaliacoesAdmin.filter(a =>
      (!busca || [a.produto, a.cliente, a.comentario].some(t => (t || '').toLowerCase().includes(busca))) &&
      (!nota || a.nota === nota) &&
      (!vis || (vis === 'visivel' ? a.visivel : !a.visivel)));
    $('#tabela-avaliacoes').html(paginar('avaliacoes', lista).map(a => `
      <tr class="${a.visivel ? '' : 'inativo'}">
        <td>${caixaSelecao('avaliacoes', a.id, `avaliação de ${esc(a.cliente)}`)}</td>
        <td><a href="produto.html?slug=${encodeURIComponent(a.slug)}" target="_blank">${esc(a.produto)}</a></td>
        <td class="small">${esc(a.cliente)}</td>
        <td class="text-nowrap">${estrelas(a.nota)}</td>
        <td class="small" style="max-width:360px">${esc(a.comentario)}</td>
        <td class="small">${data(a.criado_em)}</td>
        <td class="text-end text-nowrap"><div class="form-check form-switch d-inline-block align-middle"><input class="form-check-input" type="checkbox" role="switch" data-visivel="${a.id}" ${a.visivel ? 'checked' : ''} aria-label="Avaliação visível na loja"></div>
          <button class="btn btn-sm btn-light text-danger ms-1" data-excluir-avaliacao="${a.id}" aria-label="Excluir avaliação"><i class="bi bi-trash3"></i></button></td>
      </tr>`).join('') || `<tr><td colspan="7" class="text-secondary">${avaliacoesAdmin.length ? 'Nenhuma avaliação encontrada.' : 'Nenhuma avaliação ainda.'}</td></tr>`);
    atualizarLote('avaliacoes');
  }
  redesenhar.avaliacoes = desenharAvaliacoesAdmin;
  $('#busca-avaliacoes').on('input', filtrar('avaliacoes'));
  $('#filtro-nota, #filtro-visivel').on('change', filtrar('avaliacoes'));
  $('#tabela-avaliacoes').on('change', '[data-visivel]', function () {
    api('PATCH', `/api/admin/avaliacoes/${$(this).data('visivel')}`, { visivel: this.checked })
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarAvaliacoes(); })
      .catch(err => aviso(err.erro, 'erro'));
  });
  $('#tabela-avaliacoes').on('click', '[data-excluir-avaliacao]', async function () {
    if (!(await RS.confirmar({ titulo: 'Excluir avaliação?', mensagem: 'A avaliação some da loja e sai da média do produto. Para só escondê-la, use a chave "Visível".', botao: 'Excluir' }))) return;
    api('DELETE', `/api/admin/avaliacoes/${$(this).data('excluirAvaliacao')}`)
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarAvaliacoes(); })
      .catch(err => aviso(err.erro, 'erro'));
  });

  // ------------------------------------------------------------------ Histórico de alterações
  // O servidor filtra e pagina (30 por página); a lista de tipos vem na própria resposta.
  const CORES_ACAO = { criou: 'success', excluiu: 'danger', cancelou: 'danger', editou: 'primary', duplicou: 'info' };
  function carregarHistorico() {
    const filtros = { pagina: paginaDe.historico || 1 };
    const recurso = $('#filtro-recurso').val();
    const busca = $('#busca-historico').val().trim();
    if (recurso) filtros.recurso = recurso;
    if (busca) filtros.busca = busca;
    api('GET', '/api/admin/registros', filtros).then(r => {
      paginaDe.historico = r.pagina;
      // Preenche o filtro de tipos uma vez, com os nomes que o servidor usa.
      if ($('#filtro-recurso option').length === 1) {
        $('#filtro-recurso').append(Object.entries(r.recursos).map(([v, x]) => `<option value="${esc(v)}">${esc(x.nome)}</option>`).join(''));
      }
      const nomeRecurso = v => (r.recursos[v] ? r.recursos[v].nome : v);
      $('#tabela-historico').html(r.registros.map(g => `
        <tr>
          <td class="small text-nowrap">${dataHora(g.criado_em)}</td>
          <td class="small">${esc(g.usuario_nome)}</td>
          <td><span class="badge text-bg-${CORES_ACAO[g.acao] || 'secondary'}">${esc(g.acao)}</span></td>
          <td class="small"><span class="text-secondary">${esc(nomeRecurso(g.recurso))}</span>${g.item ? `<br><strong>${esc(g.item)}</strong>` : ''}</td>
          <td class="small text-secondary" style="max-width:360px">${esc(g.detalhe || '')}</td>
        </tr>`).join('') || `<tr><td colspan="5" class="text-secondary">${busca || recurso ? 'Nenhum registro encontrado.' : 'Nenhuma alteração registrada ainda.'}</td></tr>`);
      desenharPaginacao('historico', r.pagina, r.paginas, r.total, r.porPagina);
    }).catch(err => $('#tabela-historico').html(erroTabela(5)(err)));
  }
  redesenhar.historico = carregarHistorico;
  $('#filtro-recurso').on('change', filtrar('historico'));
  let esperaBuscaHistorico;
  $('#busca-historico').on('input', () => { clearTimeout(esperaBuscaHistorico); esperaBuscaHistorico = setTimeout(filtrar('historico'), 350); });

  // ------------------------------------------------------------------ Newsletter
  let inscritos = [];
  function carregarNewsletter() {
    api('GET', '/api/admin/newsletter').then(lista => { inscritos = lista; desenharNewsletter(); })
      .catch(err => $('#tabela-newsletter').html(erroTabela(5)(err)));
  }
  // A busca filtra a lista já carregada (sem nova consulta ao servidor).
  function desenharNewsletter() {
    const termo = $('#busca-newsletter').val().trim().toLowerCase();
    const lista = termo ? inscritos.filter(n => n.email.includes(termo) || (n.nome || '').toLowerCase().includes(termo)) : inscritos;
    $('#total-newsletter').text(`${inscritos.length} ${inscritos.length === 1 ? 'inscrito' : 'inscritos'}`);
    $('#tabela-newsletter').html(paginar('newsletter', lista).map(n => `
      <tr>
        <td class="small"><a href="mailto:${esc(n.email)}">${esc(n.email)}</a></td>
        <td class="small">${n.nome ? esc(n.nome) : '<span class="text-secondary">Sem conta</span>'}</td>
        <td class="small">${dataHora(n.criado_em)}</td>
        <td>${Number(n.cuponsUsados) ? `<span class="badge text-bg-success">Usado ${n.cuponsUsados}x</span>` : '<span class="badge text-bg-light border">Não usado</span>'}</td>
        <td class="text-end"><button class="btn btn-sm btn-light text-danger" data-excluir-inscrito="${esc(n.email)}" aria-label="Remover ${esc(n.email)} da newsletter"><i class="bi bi-trash3"></i></button></td>
      </tr>`).join('') || `<tr><td colspan="5" class="text-secondary">${termo ? 'Nenhum e-mail encontrado.' : 'Nenhum inscrito ainda.'}</td></tr>`);
  }
  redesenhar.newsletter = desenharNewsletter;
  $('#busca-newsletter').on('input', filtrar('newsletter'));
  $('#tabela-newsletter').on('click', '[data-excluir-inscrito]', async function () {
    const email = String($(this).data('excluirInscrito'));
    if (!(await RS.confirmar({ titulo: 'Remover da newsletter?', mensagem: `${email} deixa de receber as novidades. A pessoa pode se inscrever de novo pelo rodapé.`, botao: 'Remover' }))) return;
    api('DELETE', `/api/admin/newsletter/${encodeURIComponent(email)}`)
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarNewsletter(); })
      .catch(err => aviso(err.erro, 'erro'));
  });

  // ------------------------------------------------------------------ Mensagens
  let mensagens = [];
  const modalResposta = new bootstrap.Modal('#modal-resposta');
  let respondendo = null;
  function carregarMensagens() {
    api('GET', '/api/admin/mensagens').then(lista => {
      mensagens = lista;
      podarSelecao('mensagens', lista);
      $('#badge-mensagens').text(lista.filter(m => !m.lida).length).prop('hidden', !lista.some(m => !m.lida));
      desenharMensagens();
    }).catch(err => aviso(err.erro, 'erro'));
  }
  // Busca no nome, e-mail, mensagem ou resposta; filtros de situação e de assunto.
  function desenharMensagens() {
    const busca = $('#busca-mensagens').val().trim().toLowerCase();
    const sit = $('#filtro-mensagens').val();
    const assunto = $('#filtro-assunto').val();
    const lista = mensagens.filter(m =>
      (!busca || [m.nome, m.email, m.mensagem, m.resposta].some(t => (t || '').toLowerCase().includes(busca))) &&
      (!assunto || m.assunto === assunto) &&
      (!sit || (sit === 'nao_lida' && !m.lida) || (sit === 'sem_resposta' && !m.resposta) || (sit === 'respondida' && m.resposta)));
    const pagina = paginar('mensagens', lista);
    // Caixa "selecionar todas da página" (as mensagens são cartões, não linhas de tabela).
    $('#selecionar-pagina-mensagens').prop('hidden', !pagina.length);
    $('#lista-mensagens').html(pagina.map(m => `
        <article class="rs-cartao rs-mensagem ${m.lida ? '' : 'nao-lida'}">
          <div class="d-flex justify-content-between flex-wrap gap-2 mb-2">
            <div class="d-flex gap-2 align-items-start">
              <span class="pt-1">${caixaSelecao('mensagens', m.id, `mensagem de ${esc(m.nome)}`)}</span>
              <div><strong>${esc(m.nome)}</strong> <a href="mailto:${esc(m.email)}" class="small">${esc(m.email)}</a><br>
                <span class="badge text-bg-light border">${ASSUNTOS[m.assunto] || esc(m.assunto)}</span> ${m.lida ? '' : '<span class="badge text-bg-danger">Nova</span>'}
                ${m.resposta ? '<span class="badge text-bg-success"><i class="bi bi-check2 me-1" aria-hidden="true"></i>Respondida</span>' : ''}</div>
            </div>
            <small class="text-secondary">${dataHora(m.criado_em)}</small>
          </div>
          <p class="mb-3" style="white-space:pre-line">${esc(m.mensagem)}</p>
          ${m.resposta ? `
          <div class="rs-resposta mb-3">
            <small class="d-block text-secondary mb-1"><i class="bi bi-reply me-1" aria-hidden="true"></i>Resposta da loja · ${dataHora(m.respondida_em)}</small>
            <p class="mb-0" style="white-space:pre-line">${esc(m.resposta)}</p>
          </div>` : ''}
          <div class="d-flex flex-wrap gap-2">
            <button class="btn btn-sm btn-rs-sec" data-responder="${m.id}"><i class="bi ${m.resposta ? 'bi-pencil' : 'bi-reply'} me-1"></i>${m.resposta ? 'Editar resposta' : 'Responder'}</button>
            <button class="btn btn-sm btn-light" data-lida="${m.id}" data-valor="${m.lida ? 0 : 1}"><i class="bi ${m.lida ? 'bi-envelope' : 'bi-envelope-open'} me-1"></i>Marcar como ${m.lida ? 'não lida' : 'lida'}</button>
            <button class="btn btn-sm btn-light text-danger ms-auto" data-excluir-msg="${m.id}" aria-label="Excluir mensagem"><i class="bi bi-trash3"></i></button>
          </div>
        </article>`).join('') || `<div class="rs-vazio rs-cartao"><i class="bi bi-inbox"></i><p class="text-secondary mt-2 mb-0">${mensagens.length ? 'Nenhuma mensagem encontrada.' : 'Nenhuma mensagem.'}</p></div>`);
    atualizarLote('mensagens');
  }
  redesenhar.mensagens = desenharMensagens;
  $('#busca-mensagens').on('input', filtrar('mensagens'));
  $('#filtro-mensagens, #filtro-assunto').on('change', filtrar('mensagens'));
  // Atualiza o link "Enviar também pelo seu e-mail" com o texto digitado até agora.
  function linkEmailResposta() {
    if (!respondendo) return;
    const corpo = `${$('#r-resposta').val()}\n\n> ${respondendo.mensagem.replace(/\n/g, '\n> ')}`;
    $('#resposta-email').attr('href', `mailto:${respondendo.email}?subject=${encodeURIComponent('Re: contato Riff Store')}&body=${encodeURIComponent(corpo)}`);
  }
  $('#r-resposta').on('input', linkEmailResposta);
  $('#modal-resposta').on('shown.bs.modal', () => $('#r-resposta').trigger('focus'));

  $('#form-resposta').on('submit', function (e) {
    e.preventDefault();
    const $f = $(this);
    limparErros($f);
    const resposta = $('#r-resposta').val().trim();
    if (resposta.length < 5) return mostrarErros($f, { resposta: 'Escreva a resposta (pelo menos 5 caracteres).' });
    const $btn = $f.find('[type=submit]').prop('disabled', true);
    api('POST', `/api/admin/mensagens/${respondendo.id}/resposta`, { resposta })
      .then(r => {
        aviso(r.mensagem, 'sucesso');
        modalResposta.hide();
        carregarMensagens();
        api('GET', '/api/admin/resumo').then(atualizarBadges);
      })
      .catch(err => (err.campos && Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')))
      .finally(() => $btn.prop('disabled', false));
  });

  $('#lista-mensagens')
    .on('click', '[data-responder]', function () {
      respondendo = mensagens.find(m => m.id === $(this).data('responder'));
      if (!respondendo) return;
      limparErros($('#form-resposta'));
      $('#titulo-modal-resposta').text(`Responder ${respondendo.nome.split(' ')[0]}`);
      $('#resposta-original').html(`
        <small class="d-block text-secondary mb-1">${esc(respondendo.nome)} &lt;${esc(respondendo.email)}&gt; · ${ASSUNTOS[respondendo.assunto] || esc(respondendo.assunto)} · ${dataHora(respondendo.criado_em)}</small>
        <p class="mb-0" style="white-space:pre-line">${esc(respondendo.mensagem)}</p>`);
      $('#r-resposta').val(respondendo.resposta || '');
      linkEmailResposta();
      modalResposta.show();
    })
    .on('click', '[data-lida]', function () {
      api('PATCH', `/api/admin/mensagens/${$(this).data('lida')}`, { lida: $(this).data('valor') === 1 }).then(carregarMensagens);
    })
    .on('click', '[data-excluir-msg]', async function () {
      if (!(await RS.confirmar({ titulo: 'Excluir mensagem?', mensagem: 'A mensagem será apagada do painel.', botao: 'Excluir' }))) return;
      api('DELETE', `/api/admin/mensagens/${$(this).data('excluirMsg')}`).then(r => { aviso(r.mensagem, 'sucesso'); carregarMensagens(); });
    });

  // ------------------------------------------------------------------ Configurações
  function carregarConfig() {
    api('GET', '/api/configuracoes').then(c => {
      Object.entries(c).forEach(([k, v]) => $(`#form-config [name="${k}"]`).val(v));
    });
  }
  $('#form-config').on('submit', function (e) {
    e.preventDefault();
    const dados = {};
    $(this).serializeArray().forEach(({ name, value }) => { dados[name] = value.trim(); });
    limparErros($(this));
    api('PUT', '/api/admin/configuracoes', dados).then(r => aviso(r.mensagem, 'sucesso'))
      .catch(err => (Object.keys(err.campos).length ? mostrarErros($(this), err.campos) : aviso(err.erro, 'erro')));
  });
});
