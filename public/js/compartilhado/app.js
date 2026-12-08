/*
 * Módulo compartilhado pelas páginas: navegação, formatação, API, carrinho e avisos.
 * window.RS expõe as funções usadas pelos scripts de cada página.
 * Promessas organizam requisições assíncronas, e eventos atualizam a interface.
 */
/*
 * Riff Store: script comum a todas as páginas.
 * - Monta o cabeçalho e o rodapé
 * - Guarda o carrinho no localStorage
 * - Fornece funções de apoio (API, formatação, cards de produto, contagem regressiva, avisos)
 */
(function ($) {
  'use strict';

  const CHAVE_CARRINHO = 'riff_carrinho';

  // ------------------------------------------------------------------ Utilitários
  const formatoMoeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const formatoData = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const formatoDataHora = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  function moeda(v) { return formatoMoeda.format(Number(v) || 0); }
  function data(d) { return formatoData.format(new Date(d)); }
  function dataHora(d) { return formatoDataHora.format(new Date(d)); }

  // Escapa texto antes de inseri-lo como HTML (evita injeção de código)
  function esc(texto) {
    return String(texto ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  function parametro(nome) { return new URLSearchParams(location.search).get(nome); }

  // Requisição à API do Express por AJAX (jQuery). Devolve uma Promise com o JSON da resposta.
  // A Promise padroniza sucesso e falha do AJAX para os scripts de todas as páginas.
  function api(metodo, url, dados) {
    return new Promise((resolve, reject) => {
      $.ajax({
        url,
        method: metodo,
        data: dados && metodo !== 'GET' ? JSON.stringify(dados) : dados,
        contentType: 'application/json; charset=utf-8',
        dataType: 'json'
      })
        .done(resolve)
        .fail(xhr => {
          const resp = xhr.responseJSON || {};
          // dados: a resposta completa, para rotas que explicam o erro com mais campos (ex.: campanha agendada).
          reject({ status: xhr.status, erro: resp.erro || 'Não foi possível conectar ao servidor.', campos: resp.campos || {}, dados: resp });
        });
    });
  }

  // Nome do arquivo da página atual (ex.: "produto.html")
  function paginaAtual() { return location.pathname.split('/').pop() || 'index.html'; }

  // ------------------------------------------------------------------ Imagens de produto
  // As fotos já estão incluídas em img/fotos/. Se alguma não
  // carregar (ex.: imagem cadastrada errada no painel), mostra a imagem neutra.
  function reservaDaImagem(src) {
    return /img\/fotos\//.test(src) ? 'img/site/sem-imagem.svg' : null;
  }
  document.addEventListener('error', e => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || img.dataset.reserva) return;
    const reserva = reservaDaImagem(img.getAttribute('src') || '');
    if (reserva) { img.dataset.reserva = '1'; img.src = reserva; }
  }, true);

  // ------------------------------------------------------------------ Fotos
  // Carrega a foto local img/fotos/<nome>.jpg (créditos em img/CREDITOS.md).
  const cacheFotos = new Map();
  function carregarFoto(nome) {
    if (!cacheFotos.has(nome)) {
      cacheFotos.set(nome, new Promise((resolve, reject) => {
        const url = `img/fotos/${nome}.jpg`;
        const img = new Image();
        // endereço absoluto: em variáveis CSS um caminho relativo seria lido a partir da pasta css/
        img.onload = () => resolve(new URL(url, location.href).href);
        img.onerror = () => reject(new Error(`foto indisponível: ${nome}`));
        img.src = url;
      }));
    }
    return cacheFotos.get(nome);
  }
  // <img data-foto="nome"> e elementos com fundo data-bg-foto="nome"
  function aplicarFotos(contexto) {
    $(contexto || document).find('img[data-foto]').each(function () {
      const $img = $(this);
      const nome = $img.attr('data-foto');
      $img.removeAttr('data-foto').addClass('rs-foto');
      carregarFoto(nome).then(url => $img.attr('src', url).addClass('carregada'))
        .catch(() => { if ($img.data('fallback')) $img.attr('src', $img.data('fallback')).addClass('carregada'); });
    });
    $(contexto || document).find('[data-bg-foto]').each(function () {
      const el = this;
      const nome = el.getAttribute('data-bg-foto');
      el.removeAttribute('data-bg-foto');
      carregarFoto(nome).then(url => { el.style.setProperty('--foto', `url("${url}")`); el.classList.add('com-foto'); }).catch(() => {});
    });
  }

  // ------------------------------------------------------------------ Avisos (toasts)
  function aviso(mensagem, tipo = 'info', opcoes = {}) {
    let $caixa = $('#rs-toasts');
    if (!$caixa.length) $caixa = $('<div id="rs-toasts" class="rs-toasts" role="status" aria-live="polite"></div>').appendTo('body');
    const icone = { sucesso: 'bi-check-circle-fill', erro: 'bi-exclamation-octagon-fill', info: 'bi-info-circle-fill' }[tipo] || 'bi-info-circle-fill';
    const $t = $(`
      <div class="rs-toast ${tipo}">
        ${opcoes.imagem ? `<img src="${esc(opcoes.imagem)}" alt="" width="46" height="46">` : `<i class="bi ${icone}" aria-hidden="true"></i>`}
        <div class="small"><div class="fw-semibold">${esc(mensagem)}</div>${opcoes.html || ''}</div>
        <button type="button" class="fechar" aria-label="Fechar aviso"><i class="bi bi-x-lg"></i></button>
      </div>`);
    $caixa.append($t);
    const fechar = () => { $t.addClass('saindo'); setTimeout(() => $t.remove(), 300); };
    $t.find('.fechar').on('click', fechar);
    setTimeout(fechar, opcoes.duracao || 4200);
  }

  // ------------------------------------------------------------------ Carrinho (localStorage)
  // Quantidade e tamanho identificam a escolha do cliente; localStorage persiste o carrinho.
  const carrinho = {
    itens() {
      try { return JSON.parse(localStorage.getItem(CHAVE_CARRINHO)) || []; } catch (e) { return []; }
    },
    salvar(itens) {
      localStorage.setItem(CHAVE_CARRINHO, JSON.stringify(itens));
      atualizarBadge(true);
      enviarCarrinhoParaConta();
      $(document).trigger('carrinho:alterado');
    },
    chave(id, tamanho) { return `${id}|${tamanho || ''}`; },
    // opcoes.origem: foto do produto que "voa" até o ícone do carrinho;
    // opcoes.gatilho: botão que recebe o foco de volta quando o mini-carrinho fecha.
    // opcoes.semPainel: adiciona sem animação nem mini-carrinho (vários itens de uma vez).
    adicionar(produto, quantidade = 1, tamanho = null, opcoes = {}) {
      const itens = this.itens();
      const chave = this.chave(produto.id, tamanho);
      const existente = itens.find(i => i.chave === chave);
      // Vestuário: o limite é o estoque do tamanho escolhido; os demais produtos usam o total.
      const limite = estoqueDe(produto, tamanho);
      const noCarrinho = existente ? existente.quantidade : 0;
      if (noCarrinho + quantidade > limite) {
        aviso(`Só temos ${limite} unidade(s) de "${produto.nome}"${tamanho ? ` no tamanho ${tamanho}` : ''} em estoque.`, 'erro');
        return false;
      }
      if (existente) {
        existente.quantidade += quantidade;
        existente.preco = produto.precoFinal;
        existente.estoque = limite;
      } else {
        itens.push({
          chave, id: produto.id, slug: produto.slug, nome: produto.nome, banda: produto.banda,
          imagem: produto.imagem, preco: produto.precoFinal, estoque: limite, tamanho, quantidade
        });
      }
      this.salvar(itens);
      if (!opcoes.semPainel) confirmarAdicao(produto, tamanho, opcoes.origem, opcoes.gatilho);
      return true;
    },
    alterar(chave, quantidade) {
      const itens = this.itens();
      const item = itens.find(i => i.chave === chave);
      if (!item) return;
      item.quantidade = Math.max(1, Math.min(quantidade, item.estoque, 20));
      this.salvar(itens);
    },
    remover(chave) { this.salvar(this.itens().filter(i => i.chave !== chave)); },
    limpar() { this.salvar([]); },
    quantidade() { return this.itens().reduce((s, i) => s + i.quantidade, 0); },
    subtotal() { return Math.round(this.itens().reduce((s, i) => s + i.preco * i.quantidade, 0) * 100) / 100; }
  };

  // ------------------------------------------------------------------ Cupom e CEP
  // O navegador guarda só o código do cupom e o CEP informado; o desconto e o frete
  // são sempre calculados pelo servidor (POST /api/carrinho/calcular).
  const CHAVE_CUPOM = 'riff_cupom';
  const cupom = {
    atual() {
      try {
        const c = JSON.parse(localStorage.getItem(CHAVE_CUPOM));
        return c && c.codigo ? String(c.codigo) : null;
      } catch (e) { return null; }
    },
    salvar(codigo) { try { localStorage.setItem(CHAVE_CUPOM, JSON.stringify({ codigo })); } catch (e) { /* ignora */ } },
    remover() { try { localStorage.removeItem(CHAVE_CUPOM); } catch (e) { /* ignora */ } },
    // e-mail inscrito na newsletter neste navegador (ajuda a liberar o cupom antes do login)
    emailNewsletter() { try { return localStorage.getItem('riff_newsletter') || ''; } catch (e) { return ''; } }
  };
  const cep = {
    atual() { try { return localStorage.getItem('riff_cep') || ''; } catch (e) { return ''; } },
    salvar(valor) { try { localStorage.setItem('riff_cep', valor); } catch (e) { /* ignora */ } }
  };

  // Pede ao servidor os valores do carrinho guardado. extras: { cep, uf, pagamento, parcelas, email, cupom }
  function calcularCarrinho(extras = {}) {
    return api('POST', '/api/carrinho/calcular', {
      itens: carrinho.itens().map(i => ({ id: i.id, quantidade: i.quantidade, tamanho: i.tamanho })),
      cupom: cupom.atual(),
      cep: cep.atual(),
      email: cupom.emailNewsletter(),
      ...extras
    });
  }

  // Atualiza o carrinho local com o resultado do servidor (preço, estoque, itens removidos)
  // e devolve as mensagens para o cliente. Não dispara novo cálculo se nada mudou.
  function sincronizarCarrinho(calculo) {
    const locais = carrinho.itens();
    const porChave = new Map(calculo.itens.map(i => [i.chave, i]));
    let mudou = false;
    const atualizados = locais.filter(l => {
      const s = porChave.get(l.chave);
      if (!s) { mudou = true; return false; }
      if (s.preco !== l.preco || s.estoque !== l.estoque || s.quantidade !== l.quantidade) {
        mudou = true;
        Object.assign(l, { preco: s.preco, estoque: s.estoque, quantidade: s.quantidade });
      }
      return true;
    });
    if (mudou) {
      try { localStorage.setItem(CHAVE_CARRINHO, JSON.stringify(atualizados)); } catch (e) { /* ignora */ }
      atualizarBadge(false);
      enviarCarrinhoParaConta();
    }
    return calculo.avisos.map(a => a.mensagem);
  }

  // ------------------------------------------------------------------ Carrinho salvo na conta
  // Com login, o carrinho também fica no banco (tabela carrinhos). Cada mudança local é enviada
  // com fetch keepalive, que termina mesmo se o cliente trocar de página logo depois.
  // Várias mudanças no mesmo instante (ex.: "comprar novamente") viram um único envio, e só um envio
  // fica em andamento por vez: o que mudar enquanto ele não termina é enviado logo depois, já atualizado.
  let carrinhoAgendado = false;
  let carrinhoEnviando = false;
  let carrinhoPendente = false;
  function enviarCarrinhoParaConta() {
    if (!usuarioAtual || carrinhoAgendado) return;
    carrinhoAgendado = true;
    queueMicrotask(() => { carrinhoAgendado = false; enviarAgora(); });
  }
  function enviarAgora() {
    if (carrinhoEnviando) { carrinhoPendente = true; return; }
    carrinhoEnviando = true;
    const itens = carrinho.itens().map(i => ({ id: i.id, quantidade: i.quantidade, tamanho: i.tamanho }));
    fetch('/api/carrinho', {
      method: 'PUT', keepalive: true, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ itens })
    }).catch(() => { /* sem conexão: a próxima mudança tenta de novo */ })
      .finally(() => {
        carrinhoEnviando = false;
        if (carrinhoPendente) { carrinhoPendente = false; enviarAgora(); }
      });
  }

  // Converte um item calculado pelo servidor no formato guardado no navegador.
  const itemLocal = i => ({
    chave: i.chave, id: i.id, slug: i.slug, nome: i.nome, banda: i.banda, imagem: i.imagem,
    preco: i.preco, estoque: i.estoque, tamanho: i.tamanho, quantidade: i.quantidade
  });

  // Compara o carrinho guardado com os dados atuais e monta avisos de preço que mudou.
  function avisosDeMudanca(antes, calculo) {
    const anterior = new Map(antes.map(i => [i.chave, i]));
    const mensagens = calculo.avisos.map(a => a.mensagem);
    for (const i of calculo.itens) {
      const a = anterior.get(i.chave);
      if (a && a.preco !== i.preco) {
        mensagens.push(`${i.nome}: o preço ${i.preco < a.preco ? 'baixou' : 'subiu'} de ${moeda(a.preco)} para ${moeda(i.preco)}.`);
      }
    }
    return mensagens;
  }

  // Uma vez por sessão do navegador: junta o carrinho local com o da conta (com login) ou
  // confere preços e estoque (sem login) e avisa o cliente do que mudou desde a última visita.
  // Carrinho e checkout mostram os próprios avisos, então lá o aviso flutuante não aparece.
  function conferirCarrinhoAoAbrir(u) {
    const marca = `riff_carrinho_conferido_${u ? u.id : 'visitante'}`;
    try { if (sessionStorage.getItem(marca)) return; sessionStorage.setItem(marca, '1'); } catch (e) { /* ignora */ }
    const antes = carrinho.itens();
    if (!u && !antes.length) return;
    const pedido = u
      ? api('POST', '/api/carrinho/mesclar', { itens: antes.map(i => ({ id: i.id, quantidade: i.quantidade, tamanho: i.tamanho })) })
      : calcularCarrinho();
    pedido.then(c => {
      const mensagens = avisosDeMudanca(antes, c);
      // Com login, o resultado da mesclagem substitui o carrinho local (pode trazer itens de outro aparelho).
      if (u) {
        localStorage.setItem(CHAVE_CARRINHO, JSON.stringify(c.itens.map(itemLocal)));
        atualizarBadge(false);
        if (c.itens.length > antes.length) mensagens.push('Recuperamos os itens que estavam no carrinho da sua conta.');
      } else {
        sincronizarCarrinho(c);
      }
      $(document).trigger('carrinho:alterado');
      if (mensagens.length && !['carrinho.html', 'checkout.html'].includes(paginaAtual())) {
        aviso('Seu carrinho foi atualizado', 'info', {
          duracao: 9000,
          html: `<ul class="mb-1 ps-3">${mensagens.slice(0, 4).map(m => `<li>${esc(m)}</li>`).join('')}</ul><a href="carrinho.html">Ver carrinho →</a>`
        });
      }
    }).catch(() => { /* sem conexão: confere na próxima página */ });
  }

  // ------------------------------------------------------------------ Favoritos
  // Lista de ids no navegador; com login, cada mudança vai para a conta (tabela favoritos).
  const CHAVE_FAVORITOS = 'riff_favoritos';
  const favoritos = {
    ids() {
      try { return (JSON.parse(localStorage.getItem(CHAVE_FAVORITOS)) || []).map(Number); } catch (e) { return []; }
    },
    tem(id) { return this.ids().includes(Number(id)); },
    gravar(ids) {
      try { localStorage.setItem(CHAVE_FAVORITOS, JSON.stringify([...new Set(ids.map(Number))])); } catch (e) { /* ignora */ }
      atualizarFavoritos();
      $(document).trigger('favoritos:alterado');
    },
    alternar(id, nome) {
      id = Number(id);
      const marcar = !this.tem(id);
      this.gravar(marcar ? [id, ...this.ids()] : this.ids().filter(x => x !== id));
      aviso(marcar ? 'Adicionado aos favoritos' : 'Removido dos favoritos', marcar ? 'sucesso' : 'info', {
        html: nome ? `<div class="text-white-50">${esc(nome)}</div>${marcar ? '<a href="favoritos.html">Ver favoritos →</a>' : ''}` : ''
      });
      if (usuarioAtual) {
        api(marcar ? 'POST' : 'DELETE', `/api/favoritos/${id}`).catch(err => {
          // Não deu certo no servidor: desfaz a mudança local para não mostrar algo que não foi salvo.
          this.gravar(marcar ? this.ids().filter(x => x !== id) : [id, ...this.ids()]);
          aviso(err.erro, 'erro');
        });
      }
      return marcar;
    }
  };

  // Contador do cabeçalho e estado (aria-pressed) de todos os botões de favoritar da página.
  function atualizarFavoritos() {
    const ids = favoritos.ids();
    $('.rs-badge-favoritos').text(ids.length).toggle(ids.length > 0);
    $('#btn-favoritos').attr('aria-label', `Favoritos (${ids.length})`);
    $('[data-favoritar]').each(function () {
      const ativo = ids.includes(Number($(this).data('favoritar')));
      $(this).attr('aria-pressed', ativo).toggleClass('ativo', ativo)
        .find('i').toggleClass('bi-heart', !ativo).toggleClass('bi-heart-fill', ativo);
    });
  }

  $(document).on('click', '[data-favoritar]', function (e) {
    e.preventDefault();
    const $b = $(this);
    favoritos.alternar($b.data('favoritar'), $b.data('nome'));
    $b.removeClass('pulsando'); void this.offsetWidth; $b.addClass('pulsando');
  });

  // Com login, a lista do navegador é juntada à da conta uma vez por sessão do navegador.
  function mesclarFavoritos(u) {
    const marca = `riff_favoritos_conferidos_${u.id}`;
    try { if (sessionStorage.getItem(marca)) return; sessionStorage.setItem(marca, '1'); } catch (e) { /* ignora */ }
    api('POST', '/api/favoritos/mesclar', { ids: favoritos.ids() }).then(ids => favoritos.gravar(ids)).catch(() => {});
  }

  // Botão de favoritar usado nos cards e na página de produto.
  function botaoFavorito(p, classe = 'rs-card-favorito') {
    const ativo = favoritos.tem(p.id);
    return `<button type="button" class="${classe}${ativo ? ' ativo' : ''}" data-favoritar="${p.id}" data-nome="${esc(p.nome)}" aria-pressed="${ativo}" aria-label="Favoritar ${esc(p.nome)}" title="Favoritar"><i class="bi ${ativo ? 'bi-heart-fill' : 'bi-heart'}" aria-hidden="true"></i></button>`;
  }

  function atualizarBadge(animar) {
    const qtd = carrinho.quantidade();
    const $b = $('.rs-badge-carrinho').not('.rs-badge-favoritos');
    $b.text(qtd).toggle(qtd > 0);
    $('#btn-carrinho').attr('aria-label', `Carrinho (${qtd} ${qtd === 1 ? 'item' : 'itens'})`);
    if (animar) { $b.removeClass('pulo'); void $b[0]?.offsetWidth; $b.addClass('pulo'); }
  }

  // ------------------------------------------------------------------ Componentes
  function estrelas(nota, total) {
    if (nota === null || nota === undefined) return '';
    let html = '';
    for (let i = 1; i <= 5; i++) {
      html += `<i class="bi ${nota >= i ? 'bi-star-fill' : nota >= i - 0.5 ? 'bi-star-half' : 'bi-star'}" aria-hidden="true"></i>`;
    }
    return `<span class="rs-estrelas" title="Nota ${Number(nota).toFixed(1)} de 5">${html}<span class="visually-hidden">Nota ${Number(nota).toFixed(1)} de 5</span>${total !== undefined ? `<small>(${total})</small>` : ''}</span>`;
  }

  // Os selos chegam do servidor já calculados e na ordem de prioridade; aqui só viram HTML.
  const NOMES_SELOS = {
    novo: 'Novo', esgotado: 'Esgotado', ultimas: 'Últimas unidades', 'mais-vendido': 'Mais vendido',
    'edicao-limitada': 'Edição limitada', 'frete-gratis': 'Frete grátis'
  };
  function nomeSelo(p, s) {
    if (s === 'desconto') return `-${p.descontoPercentual}%`;
    if (s === 'campanha') return p.campanha ? p.campanha.selo : '';
    return NOMES_SELOS[s];
  }
  // opcoes.limite: quantos selos mostrar (cards usam 3); opcoes.soSelos: devolve só os <span>.
  function selos(p, opcoes = {}) {
    const lista = opcoes.limite ? p.selos.slice(0, opcoes.limite) : p.selos;
    const html = lista.map(s => `<span class="rs-selo rs-selo-${s}"${s === 'desconto' ? ` aria-label="${p.descontoPercentual}% de desconto"` : ''}>${esc(nomeSelo(p, s))}</span>`).join(opcoes.soSelos ? ' ' : '');
    return opcoes.soSelos ? html : `<div class="rs-selos">${html}</div>`;
  }

  // Estoque que vale para a escolha do cliente: o do tamanho (vestuário) ou o total do produto.
  function estoqueDe(produto, tamanho) {
    if (!produto.temTamanhos) return produto.estoque;
    const v = (produto.variacoes || []).find(x => x.tamanho === tamanho);
    return v ? v.estoque : 0;
  }

  // Linhas de kits e desconto progressivo de um cálculo do servidor (carrinho, checkout e mini-carrinho).
  function linhasPromocoes(c) {
    return [
      ...c.kits.map(k => `<div class="rs-resumo-linha rs-resumo-desconto"><span><i class="bi bi-box2-heart me-1" aria-hidden="true"></i>${esc(k.nome)}${k.vezes > 1 ? ` (${k.vezes}x)` : ''}</span><strong>- ${moeda(k.desconto)}</strong></div>`),
      ...c.progressivo.map(r => `<div class="rs-resumo-linha rs-resumo-desconto"><span><i class="bi bi-layers me-1" aria-hidden="true"></i>${esc(r.nome)} (${r.percentual}%)</span><strong>- ${moeda(r.desconto)}</strong></div>`)
    ].join('');
  }
  const dicaProgressivo = c => (c.dicaProgressivo ? `<i class="bi bi-lightbulb me-1" aria-hidden="true"></i>${esc(c.dicaProgressivo.mensagem)}` : '');

  // Linha do tempo do pedido (conta e rastreio) com as datas registradas no histórico do servidor.
  // Etapas sem data registrada (pedidos antigos) aparecem concluídas, mas sem horário.
  function linhaDoTempoPedido(p) {
    const datas = {};
    (p.historico || []).forEach(h => { datas[h.status] = h.data; });
    const pagamento = p.pagamento || { situacao: p.situacao_pagamento, pagoEm: p.pago_em };
    if (p.status === 'cancelado') {
      // O motivo vem da situação do pagamento: vencido, cancelado antes de pagar ou estornado.
      const motivo = pagamento.situacao === 'estornado' ? 'Cancelado a pedido do cliente. O valor pago será estornado (simulação) e os itens voltaram ao estoque.'
        : pagamento.situacao === 'cancelado' ? 'Cancelado a pedido do cliente antes do pagamento. Os itens voltaram ao estoque.'
          : 'O pagamento não foi confirmado no prazo e os itens voltaram ao estoque.';
      return `<ol class="rs-timeline"><li class="feito"><strong>Pedido recebido</strong><time>${dataHora(datas.recebido || p.criadoEm || p.criado_em)}</time></li>
        <li class="cancelado"><strong>Pedido cancelado</strong><span>${motivo}</span>${datas.cancelado ? `<time>${dataHora(datas.cancelado)}</time>` : ''}</li></ol>`;
    }
    const ordem = ['recebido', 'em_separacao', 'enviado', 'entregue'];
    const atual = ordem.indexOf(p.status);
    const codigo = p.codigoRastreio || p.codigo_rastreio;
    const etapas = [
      { nome: 'Pedido recebido', feito: true, data: datas.recebido || p.criadoEm || p.criado_em },
      { nome: pagamento.situacao === 'pendente' ? 'Aguardando pagamento' : 'Pagamento aprovado', feito: pagamento.situacao === 'aprovado', data: pagamento.pagoEm },
      { nome: 'Em separação', feito: atual >= 1, data: datas.em_separacao },
      { nome: 'Enviado', feito: atual >= 2, data: datas.enviado, extra: codigo && atual >= 2 ? `Código de rastreio (simulado): <strong class="rs-codigo-rastreio">${esc(codigo)}</strong>` : '' },
      { nome: 'Entregue', feito: atual >= 3, data: datas.entregue }
    ];
    const proxima = etapas.findIndex(e => !e.feito);
    return `<ol class="rs-timeline">${etapas.map((e, i) => `
      <li class="${e.feito ? 'feito' : i === proxima ? 'atual' : ''}"${i === proxima ? ' aria-current="step"' : ''}>
        <strong>${e.nome}</strong>${e.extra ? `<span>${e.extra}</span>` : ''}${e.feito && e.data ? `<time datetime="${esc(new Date(e.data).toISOString())}">${dataHora(e.data)}</time>` : ''}
      </li>`).join('')}</ol>`;
  }

  // Texto do parcelamento sem juros calculado pelo servidor para o produto
  function parcelas(p) {
    return p.parcelamento ? `ou ${p.parcelamento.n}x de ${moeda(p.parcelamento.valor)} sem juros` : `${moeda(p.precoPix)} no Pix`;
  }

  // Preço "de/por" com economia, valor no Pix e parcelamento. Todos os valores vêm do servidor.
  function blocoPreco(p) {
    const esgotado = p.estoque <= 0;
    return `
      <div class="rs-card-preco">
        ${p.precoOriginal ? `<span class="rs-preco-de">de <s>${moeda(p.precoOriginal)}</s> por</span>` : ''}
        <span class="rs-preco">${moeda(p.precoFinal)}</span>
      </div>
      ${p.economia ? `<div class="rs-economia">Economize ${moeda(p.economia)}</div>` : ''}
      <div class="rs-card-pagamento">${esgotado
        ? '<div class="rs-parcela">Indisponível no momento</div>'
        : `<div class="rs-pix"><strong>${moeda(p.precoPix)}</strong> no Pix</div>
           ${p.parcelamento ? `<div class="rs-parcela">ou ${p.parcelamento.n}x de ${moeda(p.parcelamento.valor)} sem juros</div>` : ''}`}</div>`;
  }

  // Card de produto usado na vitrine, destaques, ofertas, favoritos e relacionados.
  // Um único modelo de card mantém a identidade visual entre as páginas.
  function cardProduto(p, opcoes = {}) {
    const esgotado = p.estoque <= 0;
    const link = `produto.html?slug=${encodeURIComponent(p.slug)}`;
    // Segunda foto da galeria aparece ao passar o mouse (carregada só quando o card chega perto da tela).
    const segunda = p.galeria && p.galeria[1];
    return `
      <article class="rs-card ${esgotado ? 'esgotado' : ''}${segunda ? ' com-segunda-foto' : ''}">
        <div class="rs-card-img">
          ${selos(p, { limite: 3 })}
          ${botaoFavorito(p)}
          <a class="rs-card-foto" href="${link}" tabindex="-1" aria-hidden="true">
            <img src="${esc(p.imagem)}" alt="${esc(p.nome)}" loading="lazy" width="400" height="400">
            ${segunda ? `<img class="rs-card-foto-2" src="${esc(segunda)}" alt="" loading="lazy" width="400" height="400">` : ''}
          </a>
          <div class="rs-card-acoes">
            <button type="button" class="rs-card-rapido" data-ver-rapido="${p.id}" aria-label="Visualização rápida de ${esc(p.nome)}" title="Visualização rápida"><i class="bi bi-eye" aria-hidden="true"></i></button>
            ${esgotado ? '' : `<button type="button" class="rs-card-rapido" data-adicionar="${p.id}" aria-label="${p.temTamanhos ? `Escolher tamanho e adicionar ${esc(p.nome)}` : `Adicionar ${esc(p.nome)} ao carrinho`}" title="${p.temTamanhos ? 'Escolher tamanho' : 'Adicionar ao carrinho'}"><i class="bi bi-bag-plus" aria-hidden="true"></i></button>`}
          </div>
        </div>
        <div class="rs-card-corpo">
          <span class="rs-card-banda">${esc(p.banda)}</span>
          <h3 class="rs-card-nome"><a href="${link}">${esc(p.nome)}</a></h3>
          <div class="rs-card-nota">${p.mediaNotas ? estrelas(p.mediaNotas, p.totalAvaliacoes) : ''}</div>
          ${opcoes.contagem && p.promocaoFim ? `<div class="mb-2"><span class="rs-contagem-mini" data-contagem-mini="${esc(p.promocaoFim)}"><i class="bi bi-alarm"></i> <span>--</span></span></div>` : ''}
          ${blocoPreco(p)}
          <a href="${link}" class="btn ${esgotado ? 'btn-rs-sec' : 'btn-rs'} btn-sm w-100 mt-2">${esgotado ? 'Avise-me' : 'Ver detalhes'}</a>
        </div>
      </article>`;
  }

  // Cards provisórios no formato do card real, enquanto a API responde (evita saltos no layout).
  function esqueletosCards(n, classeColuna = 'col') {
    return Array.from({ length: n }, (_, i) => `
      <div class="${classeColuna}">
        <div class="rs-card rs-card-esqueleto" aria-hidden="true">
          <div class="rs-esqueleto rs-esq-foto"></div>
          <div class="rs-card-corpo">
            <div class="rs-esqueleto rs-esq-linha" style="width:40%"></div>
            <div class="rs-esqueleto rs-esq-linha" style="width:90%"></div>
            <div class="rs-esqueleto rs-esq-linha" style="width:70%"></div>
            <div class="rs-esqueleto rs-esq-preco"></div>
            <div class="rs-esqueleto rs-esq-botao"></div>
          </div>
        </div>
        ${i === 0 ? '<span class="visually-hidden" role="status">Carregando produtos...</span>' : ''}
      </div>`).join('');
  }

  // Guarda os produtos exibidos para a compra rápida pelos cards
  const produtosNaTela = new Map();
  // A compra rápida usa os objetos já carregados; o ID no botão localiza o produto neste mapa.
  function registrarProdutos(lista) { lista.forEach(p => produtosNaTela.set(String(p.id), p)); }

  const fotoDoCard = botao => $(botao).closest('.rs-card').find('.rs-card-foto img').first()[0];

  // Vestuário precisa de tamanho: abre a visualização rápida já na escolha do tamanho.
  $(document).on('click', '[data-adicionar]', function (e) {
    e.preventDefault();
    const p = produtosNaTela.get(String($(this).data('adicionar')));
    if (!p) return;
    if (p.temTamanhos) { abrirVisualizacao(p, fotoDoCard(this), this); return; }
    carrinho.adicionar(p, 1, null, { origem: fotoDoCard(this), gatilho: this });
  });
  $(document).on('click', '[data-ver-rapido]', function (e) {
    e.preventDefault();
    const p = produtosNaTela.get(String($(this).data('verRapido')));
    if (p) abrirVisualizacao(p, fotoDoCard(this), this);
  });

  // ------------------------------------------------------------------ Visualização rápida
  // Modal com fotos, preço, tamanhos e quantidade, sem sair da vitrine. O Bootstrap prende o foco
  // no modal e devolve o foco ao botão que o abriu.
  let visualizacao = null;
  function modalVisualizacao() {
    if (visualizacao) return visualizacao;
    const $m = $(`
      <div class="modal fade rs-visualizacao" id="rs-visualizacao" tabindex="-1" aria-labelledby="rs-vr-titulo" aria-hidden="true">
        <div class="modal-dialog modal-lg modal-dialog-centered modal-fullscreen-sm-down">
          <div class="modal-content">
            <div class="modal-header border-0 pb-0">
              <button type="button" class="btn-close ms-auto" data-bs-dismiss="modal" aria-label="Fechar visualização rápida"></button>
            </div>
            <div class="modal-body pt-0">
              <div class="row g-4">
                <div class="col-md-6">
                  <div class="rs-vr-foto"><div class="rs-selos" id="rs-vr-selos"></div><img id="rs-vr-img" src="" alt="" width="600" height="600"></div>
                  <div class="rs-vr-miniaturas" id="rs-vr-miniaturas"></div>
                </div>
                <div class="col-md-6">
                  <span class="rs-card-banda" id="rs-vr-banda"></span>
                  <h2 class="h3 mt-1 mb-2" id="rs-vr-titulo"></h2>
                  <div class="mb-2" id="rs-vr-nota"></div>
                  <div class="rs-vr-preco mb-3" id="rs-vr-preco"></div>
                  <form id="rs-vr-form" novalidate>
                    <fieldset class="mb-3" id="rs-vr-bloco-tamanhos" hidden>
                      <legend class="rs-rotulo">Tamanho</legend>
                      <div class="rs-tamanhos" id="rs-vr-tamanhos"></div>
                      <div class="invalid-feedback" id="rs-vr-erro-tamanho">Escolha um tamanho para continuar.</div>
                    </fieldset>
                    <div class="d-flex flex-wrap align-items-end gap-2 mb-2">
                      <div>
                        <label class="rs-rotulo" for="rs-vr-qtd">Quantidade</label>
                        <div class="rs-qtd">
                          <button type="button" data-vr-qtd="-1" aria-label="Diminuir quantidade"><i class="bi bi-dash"></i></button>
                          <input type="number" id="rs-vr-qtd" value="1" min="1" max="10" inputmode="numeric">
                          <button type="button" data-vr-qtd="1" aria-label="Aumentar quantidade"><i class="bi bi-plus"></i></button>
                        </div>
                      </div>
                      <button type="submit" class="btn btn-rs flex-grow-1" id="rs-vr-adicionar" style="height:48px"><i class="bi bi-bag-plus me-2" aria-hidden="true"></i>Adicionar ao carrinho</button>
                      <span id="rs-vr-favorito"></span>
                    </div>
                    <p class="small mb-3" id="rs-vr-estoque" role="status"></p>
                  </form>
                  <a class="small fw-semibold" id="rs-vr-detalhes" href="#">Ver todos os detalhes <i class="bi bi-arrow-right" aria-hidden="true"></i></a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>`).appendTo('body');
    visualizacao = { $m, modal: new bootstrap.Modal($m[0]), produto: null, origem: null, gatilho: null, pendente: null };

    const noCarrinho = (p, t) => carrinho.itens().filter(i => i.chave === carrinho.chave(p.id, t)).reduce((s, i) => s + i.quantidade, 0);
    const tamanho = () => $m.find('#rs-vr-tamanhos input:checked').val() || null;
    // Estoque livre para a escolha atual (tamanho escolhido, ou o maior entre os tamanhos).
    visualizacao.atualizar = () => {
      const p = visualizacao.produto;
      const t = tamanho();
      const livre = p.temTamanhos && !t
        ? Math.max(0, ...p.variacoes.map(v => v.estoque - noCarrinho(p, v.tamanho)))
        : Math.max(0, estoqueDe(p, t) - noCarrinho(p, t));
      const $q = $m.find('#rs-vr-qtd').attr('max', Math.max(1, Math.min(livre, 10)));
      $q.val(Math.max(1, Math.min(Number($q.val()) || 1, Number($q.attr('max')))));
      $m.find('#rs-vr-adicionar').prop('disabled', p.estoque <= 0 || livre <= 0);
      const estoque = estoqueDe(p, t);
      $m.find('#rs-vr-estoque').html(p.estoque <= 0 ? '<span class="text-secondary">Produto esgotado no momento.</span>'
        : livre <= 0 ? `Todo o estoque${t ? ` do tamanho ${esc(t)}` : ''} já está no seu carrinho.`
        : p.temTamanhos && !t ? '<span class="text-secondary"><i class="bi bi-rulers" aria-hidden="true"></i> Escolha um tamanho para ver a disponibilidade.</span>'
        : estoque <= 5 ? `<span class="rs-estoque-baixo"><i class="bi bi-fire" aria-hidden="true"></i> Últimas ${estoque} ${estoque === 1 ? 'unidade' : 'unidades'}${t ? ` no tamanho ${esc(t)}` : ''}.</span>`
        : `<span class="text-success"><i class="bi bi-check-circle" aria-hidden="true"></i> Em estoque${t ? ` no tamanho ${esc(t)}` : ''}.</span>`);
    };

    $m.on('change', '#rs-vr-tamanhos input', () => { $m.find('#rs-vr-bloco-tamanhos').removeClass('invalido'); $m.find('#rs-vr-erro-tamanho').hide(); visualizacao.atualizar(); });
    $m.on('click', '[data-vr-qtd]', function () {
      const $q = $m.find('#rs-vr-qtd');
      $q.val(Math.max(1, Math.min((Number($q.val()) || 1) + Number($(this).data('vrQtd')), Number($q.attr('max')))));
    });
    $m.on('click', '#rs-vr-miniaturas button', function () {
      $m.find('#rs-vr-miniaturas button').removeClass('ativo').attr('aria-pressed', 'false');
      $(this).addClass('ativo').attr('aria-pressed', 'true');
      $m.find('#rs-vr-img').attr('src', $(this).data('src'));
    });
    $m.on('submit', '#rs-vr-form', e => {
      e.preventDefault();
      const p = visualizacao.produto;
      const t = tamanho();
      if (p.temTamanhos && !t) {
        $m.find('#rs-vr-tamanhos').addClass('invalido');
        $m.find('#rs-vr-erro-tamanho').show();
        $m.find('#rs-vr-tamanhos input:enabled').first().trigger('focus');
        return;
      }
      // O modal fecha antes de adicionar: o mini-carrinho e a animação partem da foto do card.
      visualizacao.pendente = { p, t, qtd: Number($m.find('#rs-vr-qtd').val()) || 1 };
      visualizacao.modal.hide();
    });
    // Aberto por código, o modal não devolve o foco sozinho: ele volta ao botão que o abriu.
    $m.on('hidden.bs.modal', () => {
      const pendente = visualizacao.pendente;
      const gatilho = visualizacao.gatilho;
      visualizacao.pendente = null;
      if (pendente) carrinho.adicionar(pendente.p, pendente.qtd, pendente.t, { origem: visualizacao.origem, gatilho });
      else if (gatilho && gatilho.isConnected) gatilho.focus();
    });
    return visualizacao;
  }

  function abrirVisualizacao(p, origem, gatilho) {
    const v = modalVisualizacao();
    const $m = v.$m;
    v.produto = p;
    v.origem = origem;
    v.gatilho = gatilho || document.activeElement;
    const link = `produto.html?slug=${encodeURIComponent(p.slug)}`;
    $m.find('#rs-vr-img').attr({ src: p.galeria[0], alt: p.nome });
    $m.find('#rs-vr-selos').html(selos(p, { soSelos: true }));
    $m.find('#rs-vr-miniaturas').html(p.galeria.length > 1 ? p.galeria.map((src, i) => `
      <button type="button" class="${i ? '' : 'ativo'}" data-src="${esc(src)}" aria-pressed="${i ? 'false' : 'true'}" aria-label="Ver imagem ${i + 1} de ${p.galeria.length}">
        <img src="${esc(src)}" alt="" width="72" height="72" loading="lazy">
      </button>`).join('') : '');
    $m.find('#rs-vr-banda').text(p.banda);
    $m.find('#rs-vr-titulo').text(p.nome);
    $m.find('#rs-vr-nota').html(p.mediaNotas ? estrelas(p.mediaNotas, p.totalAvaliacoes) : '');
    $m.find('#rs-vr-preco').html(blocoPreco(p));
    $m.find('#rs-vr-bloco-tamanhos').prop('hidden', !p.temTamanhos).removeClass('invalido');
    $m.find('#rs-vr-erro-tamanho').hide();
    $m.find('#rs-vr-tamanhos').html((p.variacoes || []).map(va => {
      const id = `vr-tam-${va.tamanho.toLowerCase()}`;
      const esgotado = va.estoque <= 0;
      return `<input type="radio" class="btn-check" name="vr-tamanho" id="${id}" value="${esc(va.tamanho)}"${esgotado ? ' disabled' : ''}>
        <label for="${id}"${esgotado ? ' title="Esgotado neste tamanho"' : ''}>${esc(va.tamanho)}${esgotado ? '<span class="visually-hidden"> (esgotado)</span>' : ''}</label>`;
    }).join(''));
    $m.find('#rs-vr-qtd').val(1);
    $m.find('#rs-vr-favorito').html(botaoFavorito(p, 'rs-produto-favorito'));
    $m.find('#rs-vr-detalhes').attr('href', link);
    v.atualizar();
    // Ao abrir pelo botão de compra de uma camiseta, o foco vai direto para os tamanhos.
    $m.one('shown.bs.modal', () => {
      const alvo = p.temTamanhos ? $m.find('#rs-vr-tamanhos input:enabled').first() : $m.find('#rs-vr-adicionar');
      if (alvo.length) alvo.trigger('focus');
    });
    v.modal.show();
  }

  // ------------------------------------------------------------------ Contagem regressiva
  function partesTempo(fim) {
    const ms = Math.max(0, new Date(fim).getTime() - Date.now());
    return {
      ms,
      dias: Math.floor(ms / 86400000),
      horas: Math.floor(ms / 3600000) % 24,
      minutos: Math.floor(ms / 60000) % 60,
      segundos: Math.floor(ms / 1000) % 60
    };
  }
  const dois = n => String(n).padStart(2, '0');

  // Contagem grande: <div data-contagem="ISO"></div>
  function montarContagem($el, fim, aoTerminar) {
    $el.addClass('rs-contagem').attr({ role: 'timer', 'aria-live': 'off' }).html(
      ['dias', 'horas', 'min', 'seg'].map(r => `<div class="bloco"><span class="num">00</span><span class="rot">${r}</span></div>`).join('')
    );
    const $nums = $el.find('.num');
    const tick = () => {
      const t = partesTempo(fim);
      [t.dias, t.horas, t.minutos, t.segundos].forEach((v, i) => $nums.eq(i).text(dois(v)));
      $el.attr('aria-label', `Termina em ${t.dias} dias, ${t.horas} horas e ${t.minutos} minutos`);
      if (t.ms <= 0) { clearInterval(id); if (aoTerminar) aoTerminar(); }
    };
    const id = setInterval(tick, 1000);
    tick();
  }

  // Contagens pequenas dos cards (um único intervalo para todas)
  setInterval(atualizarContagensMini, 1000);
  function atualizarContagensMini() {
    $('[data-contagem-mini]').each(function () {
      const t = partesTempo($(this).data('contagemMini'));
      const $card = $(this).closest('.rs-card');
      if (t.ms <= 0) {
        // a oferta sai do ar ao expirar
        $card.closest('[class*="col"]').fadeOut(400);
        $(this).remove();
        return;
      }
      $(this).find('span').text(`${t.dias ? t.dias + 'd ' : ''}${dois(t.horas)}:${dois(t.minutos)}:${dois(t.segundos)}`);
    });
  }

  // ------------------------------------------------------------------ Validação de formulários
  function mostrarErros($form, campos) {
    // Os nomes recebidos em campos correspondem ao atributo name de cada input, inclusive senha2 no cadastro.
    $form.find('.is-invalid').removeClass('is-invalid');
    Object.entries(campos || {}).forEach(([nome, msg]) => {
      const $campo = $form.find(`[name="${nome}"]`);
      $campo.addClass('is-invalid');
      let $fb = $campo.closest('.rs-campo, .mb-3, [class*="col"]').find('.invalid-feedback').first();
      if (!$fb.length) $fb = $('<div class="invalid-feedback"></div>').insertAfter($campo.closest('.rs-senha').length ? $campo.closest('.rs-senha') : $campo);
      $fb.text(msg).show();
    });
    $form.find('.is-invalid').first().trigger('focus');
  }
  function limparErros($form) {
    $form.find('.is-invalid').removeClass('is-invalid');
    $form.find('.invalid-feedback').text('');
  }
  const regex = {
    email: /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/,
    telefone: /^\(?\d{2}\)?\s?9?\d{4}-?\d{4}$/,
    cep: /^\d{5}-?\d{3}$/
  };

  // Máscaras simples de telefone e CEP
  $(document).on('input', 'input[data-mascara="telefone"]', function () {
    const d = this.value.replace(/\D/g, '').slice(0, 11);
    this.value = d.length > 10
      ? d.replace(/(\d{2})(\d{5})(\d{0,4})/, '($1) $2-$3')
      : d.replace(/(\d{2})(\d{0,4})(\d{0,4})/, (m, a, b, c) => (b ? `(${a}) ${b}${c ? '-' + c : ''}` : a));
  });
  $(document).on('input', 'input[data-mascara="cep"]', function () {
    const d = this.value.replace(/\D/g, '').slice(0, 8);
    this.value = d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
  });
  $(document).on('input', 'input[data-mascara="cpf"]', function () {
    const d = this.value.replace(/\D/g, '').slice(0, 11);
    this.value = d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2');
  });

  // CPF: os dois últimos dígitos são verificadores (o servidor confere da mesma forma).
  function cpfValido(cpf) {
    const d = String(cpf || '').replace(/\D/g, '');
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    return [9, 10].every(tamanho => {
      let soma = 0;
      for (let i = 0; i < tamanho; i++) soma += Number(d[i]) * (tamanho + 1 - i);
      return (soma * 10) % 11 % 10 === Number(d[tamanho]);
    });
  }
  // Mostrar / ocultar senha
  $(document).on('click', '.rs-senha button', function () {
    const $in = $(this).siblings('input');
    const mostrar = $in.attr('type') === 'password';
    $in.attr('type', mostrar ? 'text' : 'password');
    $(this).attr('aria-label', mostrar ? 'Ocultar senha' : 'Mostrar senha').find('i').toggleClass('bi-eye bi-eye-slash');
  });

  // ------------------------------------------------------------------ Sessão
  let usuarioAtual = null;
  const sessaoPronta = api('GET', '/api/auth/me')
    .then(r => { usuarioAtual = r.usuario; return usuarioAtual; })
    .catch(() => null);

  // Ao sair, o carrinho e os favoritos da conta (já salvos no banco) saem deste navegador.
  function sair() {
    try {
      [CHAVE_CARRINHO, CHAVE_FAVORITOS, 'riff_cupom', 'riff_checkout'].forEach(c => { localStorage.removeItem(c); sessionStorage.removeItem(c); });
      Object.keys(sessionStorage).filter(c => /^riff_(carrinho|favoritos)_conferid/.test(c)).forEach(c => sessionStorage.removeItem(c));
    } catch (e) { /* ignora */ }
    api('POST', '/api/auth/logout').finally(() => { location.href = 'index.html'; });
  }

  // ------------------------------------------------------------------ Cabeçalho e rodapé
  const LOGO = `
    <a class="rs-logo navbar-brand me-lg-4" href="index.html" aria-label="Riff Store – página inicial">
      <img src="img/site/mao-chifrada.svg" alt="" width="35" height="46">
      <span><span class="rs-logo-nome">Riff Store</span><span class="rs-logo-sub">Merch &amp; Vinis de Rock</span></span>
    </a>`;

  // Montagem compartilhada evita repetir o menu completo em cada arquivo HTML.
  function montarCabecalho() {
    const pagina = $('body').data('pagina');
    const ativo = nome => (pagina === nome ? ' active" aria-current="page' : '');
    const promo = parametro('promocao') === '1';

    montarBarraAnuncios();

    $('#topo').addClass('rs-header').html(`
      <nav class="navbar navbar-expand-lg navbar-dark rs-navbar" aria-label="Navegação principal">
        <div class="container">
          ${LOGO}
          <div class="rs-acoes order-lg-3 ms-auto">
            <button class="btn-icone" type="button" data-bs-toggle="collapse" data-bs-target="#rs-busca" aria-expanded="false" aria-controls="rs-busca" aria-label="Abrir busca"><i class="bi bi-search"></i></button>
            <div class="dropdown" id="rs-menu-conta">
              <a class="btn-icone" href="login.html" aria-label="Entrar ou criar conta"><i class="bi bi-person"></i></a>
            </div>
            <a class="btn-icone" id="btn-favoritos" href="favoritos.html" aria-label="Favoritos"><i class="bi bi-heart"></i><span class="rs-badge-carrinho rs-badge-favoritos" style="display:none">0</span></a>
            <a class="btn-icone" id="btn-carrinho" href="carrinho.html" aria-label="Carrinho"><i class="bi bi-bag"></i><span class="rs-badge-carrinho" style="display:none">0</span></a>
            <button class="navbar-toggler ms-1" type="button" data-bs-toggle="offcanvas" data-bs-target="#rs-menu" aria-controls="rs-menu" aria-label="Abrir menu"><i class="bi bi-list"></i></button>
          </div>
          <!-- No celular o menu abre como painel lateral (offcanvas); a partir de 992 px fica na barra. -->
          <div class="offcanvas offcanvas-end rs-menu-lateral order-lg-2" tabindex="-1" id="rs-menu" aria-labelledby="rs-menu-titulo">
            <div class="offcanvas-header">
              <h2 class="offcanvas-title h5" id="rs-menu-titulo">Menu</h2>
              <button type="button" class="btn-close btn-close-white" data-bs-dismiss="offcanvas" data-bs-target="#rs-menu" aria-label="Fechar menu"></button>
            </div>
            <div class="offcanvas-body">
              <ul class="navbar-nav">
                <li class="nav-item"><a class="nav-link${ativo('home')}" href="index.html">Home</a></li>
                <li class="nav-item dropdown rs-mega">
                  <a class="nav-link dropdown-toggle${pagina === 'produtos' && !promo ? ' active' : ''}" href="produtos.html" role="button" data-bs-toggle="dropdown" aria-expanded="false">Produtos <i class="bi bi-chevron-down small ms-1" aria-hidden="true"></i></a>
                  <div class="dropdown-menu rs-megamenu">
                    <div class="rs-mega-grade">
                      <div>
                        <h3 class="dropdown-header">Categorias</h3>
                        <div id="rs-mega-categorias"><span class="dropdown-item-text small">Carregando...</span></div>
                        <a class="dropdown-item fw-semibold rs-mega-todos" href="produtos.html">Ver todos os produtos <i class="bi bi-arrow-right" aria-hidden="true"></i></a>
                      </div>
                      <div>
                        <h3 class="dropdown-header">Descubra</h3>
                        <a class="dropdown-item" href="produtos.html?ordem=novos"><i class="bi bi-stars me-2" aria-hidden="true"></i>Lançamentos</a>
                        <a class="dropdown-item" href="produtos.html?ordem=vendidos"><i class="bi bi-fire me-2" aria-hidden="true"></i>Mais vendidos</a>
                        <a class="dropdown-item" href="produtos.html?promocao=1"><i class="bi bi-percent me-2" aria-hidden="true"></i>Promoções</a>
                        <a class="dropdown-item" href="produtos.html?estoque=1"><i class="bi bi-box-seam me-2" aria-hidden="true"></i>Pronta entrega</a>
                      </div>
                      <div class="rs-mega-ofertas">
                        <h3 class="dropdown-header">Em oferta agora</h3>
                        <div id="rs-mega-ofertas"></div>
                      </div>
                    </div>
                  </div>
                </li>
                <li class="nav-item dropdown">
                  <a class="nav-link dropdown-toggle" href="produtos.html" role="button" data-bs-toggle="dropdown" aria-expanded="false">Bandas <i class="bi bi-chevron-down small ms-1" aria-hidden="true"></i></a>
                  <div class="dropdown-menu rs-dropdown-bandas">
                    <h3 class="dropdown-header">Navegue por banda</h3>
                    <div class="rs-bandas-grid" id="rs-lista-bandas"><span class="dropdown-item-text small text-secondary">Carregando...</span></div>
                  </div>
                </li>
                <li class="nav-item"><a class="nav-link${promo ? ' active" aria-current="page' : ''}" href="produtos.html?promocao=1">Promoções</a></li>
                <li class="nav-item"><a class="nav-link${ativo('sobre')}" href="sobre.html">Sobre</a></li>
                <li class="nav-item"><a class="nav-link${ativo('contato')}" href="contato.html">Contato</a></li>
              </ul>
              <div class="rs-menu-atalhos d-lg-none">
                <a href="conta.html"><i class="bi bi-person" aria-hidden="true"></i> Minha conta</a>
                <a href="favoritos.html"><i class="bi bi-heart" aria-hidden="true"></i> Favoritos</a>
                <a href="carrinho.html"><i class="bi bi-bag" aria-hidden="true"></i> Carrinho</a>
              </div>
            </div>
          </div>
        </div>
      </nav>
      <div class="collapse rs-busca" id="rs-busca">
        <div class="container py-3">
          <form action="produtos.html" method="get" role="search" id="rs-form-busca">
            <label for="rs-campo-busca" class="visually-hidden">Buscar produtos ou bandas</label>
            <i class="bi bi-search" aria-hidden="true"></i>
            <input type="search" class="form-control form-control-lg" id="rs-campo-busca" name="busca" placeholder="Busque por produto ou banda..."
              autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="rs-busca-lista" value="${esc(parametro('busca') || '')}">
            <div class="rs-autocompletar" id="rs-busca-lista" role="listbox" aria-label="Sugestões de busca" hidden></div>
          </form>
          <p class="visually-hidden" id="rs-busca-status" role="status" aria-live="polite"></p>
          <div class="rs-sugestoes mt-2"><span class="small text-secondary me-1">Populares:</span>
            <a href="produtos.html?busca=Nirvana">Nirvana</a><a href="produtos.html?categoria=vinil">Vinis</a>
            <a href="produtos.html?busca=AC%2FDC">AC/DC</a><a href="produtos.html?busca=Queen">Queen</a><a href="produtos.html?promocao=1">Ofertas</a>
          </div>
        </div>
      </div>`);

    $('#rs-busca').on('shown.bs.collapse', () => $('#rs-campo-busca').trigger('focus'));
    ativarBusca();
    encolherAoRolar();

    // Categorias do megamenu, com a quantidade de produtos de cada uma
    api('GET', '/api/categorias').then(cats => {
      $('#rs-mega-categorias').html(cats.map(c =>
        `<a class="dropdown-item d-flex justify-content-between" href="produtos.html?categoria=${encodeURIComponent(c.slug)}"><span><i class="bi ${esc(c.icone || 'bi-tag')} me-2" aria-hidden="true"></i>${esc(c.nome)}</span><span class="rs-mega-qtd">${c.total}</span></a>`).join(''));
    }).catch(() => $('#rs-mega-categorias').html('<span class="dropdown-item-text small">Indisponível</span>'));

    // Ofertas do megamenu: carregadas só na primeira vez que o menu abre
    $('.rs-mega').one('show.bs.dropdown', () => {
      api('GET', '/api/produtos/ofertas').then(lista => {
        $('#rs-mega-ofertas').html(lista.slice(0, 2).map(p => `
          <a class="rs-mega-produto" href="produto.html?slug=${encodeURIComponent(p.slug)}">
            <img src="${esc(p.imagem)}" alt="" width="64" height="64" loading="lazy">
            <span><span class="d-block small text-white">${esc(p.nome)}</span>
              <strong>${moeda(p.precoFinal)}</strong> ${p.precoOriginal ? `<s class="small">${moeda(p.precoOriginal)}</s>` : ''}</span>
          </a>`).join('') || '<span class="dropdown-item-text small">Nenhuma oferta no momento.</span>');
      }).catch(() => {});
    });

    // Lista de bandas no menu (abre a vitrine filtrada)
    api('GET', '/api/bandas').then(bandas => {
      $('#rs-lista-bandas').html(bandas.map(b =>
        `<a class="dropdown-item" href="produtos.html?bandas=${encodeURIComponent(b.nome)}">${esc(b.nome)}</a>`).join(''));
    }).catch(() => $('#rs-lista-bandas').html('<span class="dropdown-item-text small">Indisponível</span>'));

    sessaoPronta.then(montarMenuConta);
    atualizarFavoritos();
    atualizarBadge(false);
  }

  // ------------------------------------------------------------------ Barra de anúncios
  // Textos cadastrados no painel. **trecho** vira negrito depois de escapar o texto (sem HTML do banco).
  const reduzirMovimento = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function textoAnuncio(a) {
    const conteudo = `<i class="bi bi-${esc(a.icone)}" aria-hidden="true"></i> ${esc(a.texto).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')}`;
    return a.link ? `<a href="${esc(a.link)}">${conteudo}</a>` : conteudo;
  }

  // Troca automática a cada 5 segundos, com botões para voltar, avançar e pausar (WCAG 2.2.2).
  // Com "reduzir movimento" ligado, não troca sozinha; o cliente usa as setas.
  function montarBarraAnuncios() {
    const reserva = [{ texto: '**Frete grátis** em compras acima de R$ 299', icone: 'truck', link: 'produtos.html' }];
    const $barra = $(`
      <div class="rs-aviso" role="region" aria-label="Avisos da loja">
        <div class="container">
          <button type="button" class="rs-aviso-btn" data-aviso="-1" aria-label="Aviso anterior" hidden><i class="bi bi-chevron-left" aria-hidden="true"></i></button>
          <span class="rs-aviso-texto" aria-live="off">${textoAnuncio(reserva[0])}</span>
          <button type="button" class="rs-aviso-btn" data-aviso="1" aria-label="Próximo aviso" hidden><i class="bi bi-chevron-right" aria-hidden="true"></i></button>
          <button type="button" class="rs-aviso-btn rs-aviso-pausa" aria-label="Pausar avisos" aria-pressed="false" hidden><i class="bi bi-pause-fill" aria-hidden="true"></i></button>
        </div>
      </div>`).insertBefore('#topo');
    const $texto = $barra.find('.rs-aviso-texto');
    let avisos = reserva;
    let indice = 0;
    let pausado = reduzirMovimento();
    let pausaTemporaria = false;

    function mostrar(novo, manual) {
      indice = (novo + avisos.length) % avisos.length;
      // Leitores de tela anunciam a troca só quando o próprio cliente pediu.
      $texto.attr('aria-live', manual ? 'polite' : 'off');
      if (reduzirMovimento()) { $texto.html(textoAnuncio(avisos[indice])); return; }
      $texto.addClass('trocando');
      setTimeout(() => $texto.html(textoAnuncio(avisos[indice])).removeClass('trocando'), 300);
    }
    function atualizarPausa() {
      $barra.find('.rs-aviso-pausa').attr({ 'aria-pressed': pausado, 'aria-label': pausado ? 'Continuar avisos' : 'Pausar avisos' })
        .find('i').attr('class', `bi ${pausado ? 'bi-play-fill' : 'bi-pause-fill'}`);
    }

    api('GET', '/api/anuncios').then(lista => {
      if (!lista.length) { $barra.remove(); return; }
      avisos = lista;
      $texto.html(textoAnuncio(avisos[0]));
      if (avisos.length < 2) return;
      $barra.find('.rs-aviso-btn').prop('hidden', false);
      atualizarPausa();
      setInterval(() => { if (!pausado && !pausaTemporaria && !document.hidden) mostrar(indice + 1, false); }, 5000);
    }).catch(() => { /* mantém o aviso de reserva */ });

    $barra.on('click', '[data-aviso]', function () { mostrar(indice + Number($(this).data('aviso')), true); });
    $barra.on('click', '.rs-aviso-pausa', () => { pausado = !pausado; atualizarPausa(); });
    // Passar o mouse ou focar um link da barra segura o aviso atual.
    $barra.on('mouseenter focusin', () => { pausaTemporaria = true; }).on('mouseleave focusout', () => { pausaTemporaria = false; });
  }

  // ------------------------------------------------------------------ Cabeçalho que encolhe
  // A diferença entre os limites (80 px para encolher, 20 px para voltar) evita que o
  // cabeçalho fique alternando quando a página para perto do limite.
  function encolherAoRolar() {
    const $topo = $('#topo');
    let encolhido = false;
    let agendado = false;
    const conferir = () => {
      agendado = false;
      const y = window.scrollY;
      if (!encolhido && y > 80) { encolhido = true; $topo.addClass('encolhido'); }
      else if (encolhido && y < 20) { encolhido = false; $topo.removeClass('encolhido'); }
    };
    window.addEventListener('scroll', () => { if (!agendado) { agendado = true; requestAnimationFrame(conferir); } }, { passive: true });
    conferir();
  }

  // ------------------------------------------------------------------ Busca com sugestões
  // Combobox acessível: setas percorrem as sugestões, Enter abre a escolhida e Esc fecha a lista.
  // As requisições esperam 250 ms sem digitação (debounce) e respostas antigas são descartadas.
  function ativarBusca() {
    const $campo = $('#rs-campo-busca');
    const $lista = $('#rs-busca-lista');
    let espera = null;
    let numero = 0;
    let opcoes = [];
    let ativa = -1;

    const regexTermo = termo => new RegExp(`(${termo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig');
    // Destaca o termo no texto já escapado (o termo também é escapado antes de virar regex).
    const destacar = (textoLivre, termo) => esc(textoLivre).replace(regexTermo(esc(termo)), '<mark>$1</mark>');

    function fechar() {
      $lista.prop('hidden', true).empty();
      $campo.attr('aria-expanded', 'false').removeAttr('aria-activedescendant');
      opcoes = []; ativa = -1;
    }
    function marcar(i) {
      ativa = i;
      $lista.find('[role="option"]').attr('aria-selected', 'false').removeClass('ativa');
      if (i < 0) { $campo.removeAttr('aria-activedescendant'); return; }
      const $op = $lista.find(`#rs-sugestao-${i}`).attr('aria-selected', 'true').addClass('ativa');
      $campo.attr('aria-activedescendant', `rs-sugestao-${i}`);
      $op[0].scrollIntoView({ block: 'nearest' });
    }

    function mostrar(r) {
      const termo = r.termo;
      opcoes = [
        ...r.produtos.map(p => ({ href: `produto.html?slug=${encodeURIComponent(p.slug)}`, html: `
          <img src="${esc(p.imagem)}" alt="" width="48" height="48" loading="lazy">
          <span class="rs-sugestao-texto"><span class="rs-sugestao-nome">${destacar(p.nome, termo)}</span><span class="small">${esc(p.banda)}${p.esgotado ? ' · Esgotado' : ''}</span></span>
          <span class="rs-sugestao-preco">${p.precoOriginal ? `<s>${moeda(p.precoOriginal)}</s>` : ''}${moeda(p.precoFinal)}</span>` })),
        ...r.bandas.map(b => ({ href: `produtos.html?bandas=${encodeURIComponent(b.nome)}`, html: `<i class="bi bi-music-note-beamed" aria-hidden="true"></i><span class="rs-sugestao-texto"><span class="rs-sugestao-nome">Banda: ${destacar(b.nome, termo)}</span><span class="small">${b.total} produto(s)</span></span>` })),
        ...r.categorias.map(c => ({ href: `produtos.html?categoria=${encodeURIComponent(c.slug)}`, html: `<i class="bi bi-grid" aria-hidden="true"></i><span class="rs-sugestao-texto"><span class="rs-sugestao-nome">Categoria: ${destacar(c.nome, termo)}</span><span class="small">${c.total} produto(s)</span></span>` }))
      ];
      if (r.total) opcoes.push({ href: `produtos.html?busca=${encodeURIComponent(termo)}`, html: `<i class="bi bi-search" aria-hidden="true"></i><span class="rs-sugestao-texto"><strong>Ver todos os ${r.total} resultados para “${esc(termo)}”</strong></span>` });
      if (!opcoes.length) {
        $lista.html(`<p class="rs-sugestao-vazia">Nenhum produto encontrado para “${esc(termo)}”. Tente o nome da banda ou do disco.</p>`).prop('hidden', false);
        $campo.attr('aria-expanded', 'true');
        $('#rs-busca-status').text('Nenhuma sugestão.');
        return;
      }
      $lista.html(opcoes.map((o, i) => `<a class="rs-sugestao" id="rs-sugestao-${i}" role="option" aria-selected="false" href="${o.href}" tabindex="-1">${o.html}</a>`).join(''))
        .prop('hidden', false);
      $campo.attr('aria-expanded', 'true');
      ativa = -1;
      $('#rs-busca-status').text(`${opcoes.length} sugestões. Use as setas para escolher.`);
    }

    $campo.on('input', function () {
      clearTimeout(espera);
      const termo = this.value.trim();
      if (termo.length < 2) { fechar(); return; }
      espera = setTimeout(() => {
        const n = ++numero;
        api('GET', '/api/busca/sugestoes', { q: termo }).then(r => { if (n === numero && $campo.val().trim() === termo) mostrar(r); }).catch(fechar);
      }, 250);
    });
    $campo.on('keydown', e => {
      if ($lista.prop('hidden') || !opcoes.length) { if (e.key === 'Escape') fechar(); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); marcar((ativa + 1) % opcoes.length); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); marcar(ativa <= 0 ? opcoes.length - 1 : ativa - 1); }
      else if (e.key === 'Enter' && ativa >= 0) { e.preventDefault(); location.href = opcoes[ativa].href; }
      else if (e.key === 'Escape') { e.preventDefault(); fechar(); }
    });
    $lista.on('mousemove', '[role="option"]', function () { marcar(Number(this.id.replace('rs-sugestao-', ''))); });
    // Clique fora da busca fecha a lista.
    $(document).on('click', e => { if (!$(e.target).closest('#rs-form-busca').length) fechar(); });
    $('#rs-busca').on('hidden.bs.collapse', fechar);
  }

  // ------------------------------------------------------------------ Mini-carrinho
  // Painel lateral aberto ao adicionar um produto. Itens vêm do navegador; os valores, do servidor.
  function painelMiniCarrinho() {
    let $p = $('#rs-minicarrinho');
    if ($p.length) return $p;
    $p = $(`
      <div class="offcanvas offcanvas-end rs-minicarrinho" tabindex="-1" id="rs-minicarrinho" aria-labelledby="rs-minicarrinho-titulo">
        <div class="offcanvas-header">
          <h2 class="offcanvas-title h4" id="rs-minicarrinho-titulo">Seu carrinho</h2>
          <button type="button" class="btn-close" data-bs-dismiss="offcanvas" aria-label="Fechar carrinho"></button>
        </div>
        <div class="offcanvas-body">
          <p class="rs-mini-adicionado" id="rs-mini-adicionado" role="status"></p>
          <ul class="list-unstyled mb-0" id="rs-mini-itens"></ul>
        </div>
        <div class="rs-mini-rodape">
          <p class="small mb-2" id="rs-mini-frete"></p>
          <div class="rs-frete-barra mb-3" role="progressbar" aria-label="Progresso para o frete grátis" aria-valuemin="0" aria-valuemax="100" id="rs-mini-barra"><div></div></div>
          <div id="rs-mini-promocoes" class="small"></div>
          <p class="rs-dica-progressivo small" id="rs-mini-dica"></p>
          <div class="d-flex justify-content-between align-items-baseline mb-3"><span>Subtotal</span><strong class="fs-5" id="rs-mini-subtotal">–</strong></div>
          <div class="d-grid gap-2">
            <a href="checkout.html" class="btn btn-rs">Finalizar compra</a>
            <a href="carrinho.html" class="btn btn-rs-sec">Ver carrinho completo</a>
          </div>
        </div>
      </div>`).appendTo('body');
    $p.on('click', '[data-mini-remover]', function () { carrinho.remover($(this).data('miniRemover')); });
    $p.on('hidden.bs.offcanvas', () => {
      const gatilho = $p.data('gatilho');
      if (gatilho && gatilho.isConnected) gatilho.focus();
    });
    $(document).on('carrinho:alterado', () => { if ($p.hasClass('show')) desenharMiniCarrinho(); });
    return $p;
  }

  function desenharMiniCarrinho() {
    const itens = carrinho.itens();
    $('#rs-mini-itens').html(itens.map(i => `
      <li class="rs-mini-item">
        <a class="rs-item-thumb" href="produto.html?slug=${encodeURIComponent(i.slug)}"><img src="${esc(i.imagem)}" alt="" width="64" height="64"></a>
        <div class="flex-grow-1 small">
          <a class="rs-item-nome d-block" href="produto.html?slug=${encodeURIComponent(i.slug)}">${esc(i.nome)}</a>
          <span class="text-secondary">${i.quantidade} x ${moeda(i.preco)}${i.tamanho ? ` · Tam. ${esc(i.tamanho)}` : ''}</span>
        </div>
        <button type="button" class="rs-remover" data-mini-remover="${esc(i.chave)}" aria-label="Remover ${esc(i.nome)}"><i class="bi bi-trash3" aria-hidden="true"></i></button>
      </li>`).join('') || '<li class="text-secondary">Seu carrinho está vazio.</li>');
    if (!itens.length) { $('#rs-mini-subtotal').text(moeda(0)); $('#rs-mini-frete').text(''); return; }
    // Subtotal e frete grátis calculados pelo servidor (o navegador não soma preços).
    calcularCarrinho().then(c => {
      // Subtotal já com kits e desconto progressivo; cupom, frete e Pix aparecem no carrinho.
      $('#rs-mini-promocoes').html(linhasPromocoes(c));
      $('#rs-mini-dica').html(dicaProgressivo(c));
      $('#rs-mini-subtotal').text(moeda(c.subtotal - c.descontoPromocoes));
      const g = c.freteGratis;
      $('#rs-mini-barra').attr('aria-valuenow', g.percentual).find('div').css('width', `${g.percentual}%`);
      $('#rs-mini-frete').html(g.falta > 0
        ? `Faltam <strong>${moeda(g.falta)}</strong> para o <strong>frete grátis</strong>.`
        : '<i class="bi bi-check-circle-fill text-success" aria-hidden="true"></i> Você ganhou <strong>frete grátis</strong>!');
    }).catch(() => {});
  }

  function abrirMiniCarrinho(produto, tamanho, gatilho) {
    const $p = painelMiniCarrinho();
    $p.data('gatilho', gatilho || document.activeElement);
    $('#rs-mini-adicionado').html(`<i class="bi bi-check-circle-fill text-success" aria-hidden="true"></i> <strong>${esc(produto.nome)}</strong>${tamanho ? ` (tam. ${esc(tamanho)})` : ''} foi adicionado.`);
    desenharMiniCarrinho();
    bootstrap.Offcanvas.getOrCreateInstance($p[0]).show();
  }

  // Animação da foto "voando" até o ícone do carrinho (Web Animations API).
  // Sem animação quando o cliente pede menos movimento ou não há foto de origem.
  function voarParaCarrinho(origem) {
    const alvo = document.querySelector('#btn-carrinho');
    if (!origem || !alvo || reduzirMovimento() || !origem.getBoundingClientRect().width) return Promise.resolve();
    const de = origem.getBoundingClientRect();
    const para = alvo.getBoundingClientRect();
    const voo = origem.cloneNode(true);
    voo.removeAttribute('id');
    voo.className = 'rs-voo';
    voo.setAttribute('aria-hidden', 'true');
    Object.assign(voo.style, { left: `${de.left}px`, top: `${de.top}px`, width: `${de.width}px`, height: `${de.height}px` });
    document.body.appendChild(voo);
    const dx = para.left + para.width / 2 - (de.left + de.width / 2);
    const dy = para.top + para.height / 2 - (de.top + de.height / 2);
    const animacao = voo.animate([
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: `translate(${dx * 0.6}px, ${dy * 0.6 - 60}px) scale(.45)`, opacity: .9, offset: .6 },
      { transform: `translate(${dx}px, ${dy}px) scale(.08)`, opacity: .3 }
    ], { duration: 650, easing: 'cubic-bezier(.5, 0, .3, 1)' });
    return animacao.finished.catch(() => {}).then(() => voo.remove());
  }

  // Depois de adicionar: animação e mini-carrinho; no carrinho e no checkout, só um aviso.
  function confirmarAdicao(produto, tamanho, origem, gatilho) {
    if (['carrinho.html', 'checkout.html'].includes(paginaAtual())) {
      aviso('Produto adicionado ao carrinho', 'sucesso', { imagem: produto.imagem, html: `<div class="text-white-50">${esc(produto.nome)}${tamanho ? ` · ${esc(tamanho)}` : ''}</div>` });
      return;
    }
    voarParaCarrinho(origem).then(() => {
      atualizarBadge(true);
      abrirMiniCarrinho(produto, tamanho, gatilho);
    });
  }

  function montarMenuConta(u) {
    if (!u) return;
    const iniciais = u.nome.split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase();
    $('#rs-menu-conta').html(`
      <button class="btn-icone" type="button" data-bs-toggle="dropdown" aria-expanded="false" aria-label="Menu da conta de ${esc(u.nome)}">
        <span class="rs-avatar">${esc(iniciais)}</span>
      </button>
      <ul class="dropdown-menu dropdown-menu-end">
        <li><h6 class="dropdown-header">Olá, ${esc(u.nome.split(' ')[0])}</h6></li>
        ${u.perfil === 'admin' ? '<li><a class="dropdown-item" href="admin.html"><i class="bi bi-speedometer2 me-2"></i>Painel administrativo</a></li>' : ''}
        <li><a class="dropdown-item" href="conta.html#pedidos"><i class="bi bi-box-seam me-2"></i>Meus pedidos</a></li>
        <li><a class="dropdown-item" href="conta.html#dados"><i class="bi bi-person-gear me-2"></i>Meus dados</a></li>
        <li><a class="dropdown-item" href="conta.html#enderecos"><i class="bi bi-geo-alt me-2"></i>Endereços</a></li>
        <li><a class="dropdown-item" href="favoritos.html"><i class="bi bi-heart me-2"></i>Favoritos</a></li>
        <li><a class="dropdown-item" href="rastrear.html"><i class="bi bi-truck me-2"></i>Rastrear pedido</a></li>
        <li><hr class="dropdown-divider"></li>
        <li><button class="dropdown-item" type="button" data-sair><i class="bi bi-box-arrow-right me-2"></i>Sair</button></li>
      </ul>`);
  }
  $(document).on('click', '[data-sair]', sair);

  function montarRodape() {
    const ano = new Date().getFullYear();
    const coluna = (titulo, links) => `
          <div class="col-6 col-md-3 col-lg-2">
            <h2>${titulo}</h2>
            <ul>${links.map(([href, texto, classe]) => `<li><a href="${href}"${classe ? ` class="${classe}"` : ''}>${texto}</a></li>`).join('')}</ul>
          </div>`;
    $('#rodape').addClass('rs-footer').html(`
      <section class="rs-newsletter" data-bg-foto="publico-maos-pb" aria-labelledby="titulo-news">
        <div class="container">
          <div class="row align-items-center g-4">
            <div class="col-lg-6">
              <span class="rs-kicker claro">Newsletter</span>
              <h2 id="titulo-news" class="rs-display mt-2 mb-2">Ganhe 10% na primeira compra</h2>
              <p class="mb-0 text-white-50">Cadastre seu e-mail e use o cupom <strong class="text-white">ROCK10</strong>. Você também fica sabendo de lançamentos, pré-vendas de vinil e campanhas antes de todo mundo.</p>
            </div>
            <div class="col-lg-6">
              <form class="rs-form-news" id="form-news" novalidate>
                <label for="news-email" class="visually-hidden">Seu e-mail</label>
                <input type="email" id="news-email" class="form-control form-control-lg" placeholder="Digite seu melhor e-mail" autocomplete="email" required>
                <button class="btn btn-rs btn-lg" type="submit">Quero o cupom</button>
              </form>
              <small class="text-white-50 d-block mt-2">Sem spam. Você pode cancelar quando quiser. Veja a <a class="text-white" href="privacidade.html">política de privacidade</a>.</small>
            </div>
          </div>
        </div>
      </section>
      <div class="container rs-footer-principal">
        <div class="row g-4 g-lg-5">
          <div class="col-lg-3">
            ${LOGO.replace('navbar-brand me-lg-4', 'mb-3')}
            <p class="mt-3 mb-4 small rs-footer-sobre">Camisetas de bandas, discos de vinil, CDs, pôsteres e acessórios para quem vive o rock. Música. Estilo. Atitude.</p>
            <span class="rs-rotulo-base">Siga a Riff Store</span>
            <div class="rs-redes" id="rs-redes-rodape"></div>
          </div>
          ${coluna('Institucional', [['sobre.html', 'Sobre nós'], ['contato.html', 'Fale conosco'], ['trocas.html', 'Trocas e devoluções'], ['privacidade.html', 'Política de privacidade'], ['termos.html', 'Termos de uso']])}
          ${coluna('Ajuda', [['rastrear.html', 'Rastrear pedido'], ['entrega.html', 'Entrega e prazos'], ['contato.html#faq-tamanhos', 'Tabela de medidas'], ['contato.html#faq', 'Perguntas frequentes'], ['produtos.html?promocao=1', 'Promoções', 'rs-link-oferta']])}
          ${coluna('Minha conta', [['conta.html#pedidos', 'Meus pedidos'], ['conta.html#dados', 'Meus dados'], ['conta.html#enderecos', 'Endereços'], ['favoritos.html', 'Favoritos'], ['carrinho.html', 'Carrinho']])}
          <div class="col-12 col-sm-6 col-md-3 col-lg-3">
            <h2>Atendimento</h2>
            <ul class="rs-footer-contato" id="rs-contato-rodape"></ul>
          </div>
        </div>
      </div>
      <div class="rs-footer-selos">
        <div class="container">
          <div class="row g-4 align-items-center">
            <div class="col-lg-6">
              <span class="rs-rotulo-base">Formas de pagamento</span>
              <ul class="rs-bandeiras" aria-label="Formas de pagamento aceitas">
                <li title="Visa"><img src="img/pagamentos/visa.svg" alt="Visa" width="48" height="30"></li>
                <li title="Mastercard"><img src="img/pagamentos/mastercard.svg" alt="Mastercard" width="48" height="30"></li>
                <li title="Elo"><img src="img/pagamentos/elo.svg" alt="Elo" width="48" height="30"></li>
                <li class="quadrado" title="American Express"><img src="img/pagamentos/amex.svg" alt="American Express" width="30" height="30"></li>
                <li title="Hipercard"><img src="img/pagamentos/hipercard.svg" alt="Hipercard" width="48" height="30"></li>
                <li title="Diners Club"><img src="img/pagamentos/diners.svg" alt="Diners Club" width="48" height="30"></li>
                <li title="Pix"><img src="img/pagamentos/pix.svg" alt="Pix" width="48" height="30"></li>
                <li title="Boleto bancário"><img src="img/pagamentos/boleto.svg" alt="Boleto bancário" width="48" height="30"></li>
              </ul>
              <p class="rs-footer-nota" id="rs-nota-pagamento">Parcelamento no cartão · desconto no Pix</p>
            </div>
            <div class="col-lg-6">
              <span class="rs-rotulo-base">Compra segura</span>
              <!-- Selos próprios e fictícios da loja (não representam certificadoras reais) -->
              <ul class="rs-selos-compra rs-selos-rodape justify-content-start mt-2 mb-0" aria-label="Garantias da Riff Store">
                <li><img src="img/selos/compra-segura.svg" alt="Compra segura" width="168" height="52" loading="lazy"></li>
                <li><img src="img/selos/dados-protegidos.svg" alt="Dados protegidos: o cartão não é guardado" width="168" height="52" loading="lazy"></li>
                <li><img src="img/selos/troca-garantida.svg" alt="Troca garantida: primeira troca grátis em 30 dias" width="168" height="52" loading="lazy"></li>
              </ul>
            </div>
          </div>
        </div>
      </div>
      <div class="rs-footer-base">
        <div class="container">
          <div class="rs-footer-legal">
            <p class="mb-1">© ${ano} Riff Store · Merch &amp; Vinis de Rock. Todos os direitos reservados.</p>
            <p class="mb-0">Riff Store Comércio de Artigos Musicais Ltda. (empresa fictícia) · CNPJ 00.000.000/0001-00 (fictício) · Rua Imaginária do Rock, 1000 – Centro, Monte Carmelo – MG</p>
          </div>
          <a href="#topo" class="rs-voltar-topo" id="rs-voltar-topo"><i class="bi bi-arrow-up" aria-hidden="true"></i> Voltar ao topo</a>
        </div>
      </div>`);

    configuracoes.then(c => {
      if (!c) return;
      const redes = [['instagram', 'bi-instagram', 'Instagram'], ['facebook', 'bi-facebook', 'Facebook'], ['youtube', 'bi-youtube', 'YouTube'], ['whatsapp', 'bi-whatsapp', 'WhatsApp']];
      // Só links https viram ícones de rede social (o painel também recusa outros endereços).
      $('#rs-redes-rodape').html(redes.filter(([k]) => c[k] && (k === 'whatsapp' || /^https:\/\//.test(c[k]))).map(([k, i, n]) => {
        const url = k === 'whatsapp' ? `https://wa.me/55${c[k].replace(/\D/g, '')}` : c[k];
        return `<a href="${esc(url)}" target="_blank" rel="noopener" aria-label="${n} da Riff Store"><i class="bi ${i}"></i></a>`;
      }).join(''));
      $('#rs-contato-rodape').html(`
        ${c.horario ? `<li><i class="bi bi-clock me-2" aria-hidden="true"></i>${esc(c.horario)}</li>` : ''}
        ${c.whatsapp ? `<li><a href="https://wa.me/55${esc(c.whatsapp.replace(/\D/g, ''))}" target="_blank" rel="noopener"><i class="bi bi-whatsapp me-2" aria-hidden="true"></i>${esc(c.whatsapp)}</a></li>` : ''}
        ${c.telefone ? `<li><a href="tel:+55${esc(c.telefone.replace(/\D/g, ''))}"><i class="bi bi-telephone me-2" aria-hidden="true"></i>${esc(c.telefone)}</a></li>` : ''}
        ${c.email ? `<li><a href="mailto:${esc(c.email)}"><i class="bi bi-envelope me-2" aria-hidden="true"></i>${esc(c.email)}</a></li>` : ''}`);
      // Nota de pagamento com as regras do painel
      if (c.parcelas_sem_juros && c.desconto_pix) {
        $('#rs-nota-pagamento').html(`Em até <strong>${esc(c.parcelas_sem_juros)}x sem juros</strong> no cartão · <strong>${esc(String(c.desconto_pix).replace('.', ','))}% de desconto</strong> no Pix`);
      }
    });
  }

  // Newsletter: inscreve o e-mail e libera o cupom ROCK10
  $(document).on('submit', '#form-news', function (e) {
    e.preventDefault();
    const $in = $('#news-email');
    const $btn = $(this).find('button[type="submit"]');
    const email = $in.val().trim();
    if (!regex.email.test(email)) { $in.addClass('is-invalid').trigger('focus'); aviso('Informe um e-mail válido.', 'erro'); return; }
    $in.removeClass('is-invalid');
    $btn.prop('disabled', true);
    api('POST', '/api/newsletter', { email })
      .then(r => {
        $in.val('');
        try { localStorage.setItem('riff_newsletter', email.toLowerCase()); } catch (err) { /* ignora */ }
        aviso(`${r.mensagem} Digite o cupom no carrinho.`, 'sucesso', { duracao: 8000 });
      })
      .catch(err => aviso(err.erro, 'erro'))
      .finally(() => $btn.prop('disabled', false));
  });

  const configuracoes = api('GET', '/api/configuracoes').catch(() => null);

  // Exige login: redireciona para o login e volta para a página atual depois
  function exigirLogin(perfil) {
    return sessaoPronta.then(u => {
      if (!u) {
        location.href = `login.html?voltar=${encodeURIComponent(paginaAtual() + location.search)}`;
        return new Promise(() => {});
      }
      if (perfil === 'admin' && u.perfil !== 'admin') {
        location.href = 'index.html';
        return new Promise(() => {});
      }
      return u;
    });
  }

  // ------------------------------------------------------------------ Revelação ao rolar
  // Títulos e blocos de conteúdo sobem suavemente ao entrar na tela. Só recebem o efeito os que
  // começam abaixo da dobra (nada pisca no carregamento), e nada acontece com "reduzir movimento".
  const SELETOR_REVELAR = 'main .rs-secao-titulo, main .rs-editorial .row > *, main .rs-beneficios .col, main .rs-pagina-texto > h2, main [data-revelar]';
  function revelarAoRolar() {
    if (reduzirMovimento() || !('IntersectionObserver' in window)) return;
    const observador = new IntersectionObserver(entradas => entradas.forEach(e => {
      if (!e.isIntersecting) return;
      e.target.classList.add('visivel');
      observador.unobserve(e.target);
    }), { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll(SELETOR_REVELAR).forEach(el => {
      if (el.getBoundingClientRect().top < window.innerHeight) return;
      el.classList.add('rs-revelar');
      observador.observe(el);
    });
  }

  // ------------------------------------------------------------------ Tema de campanha (ex.: Black Friday)
  // Enquanto uma campanha vale para toda a loja, o site ganha um visual próprio: faixa com
  // contagem regressiva no topo, link da campanha no menu e selos e preços em destaque (CSS em
  // html.rs-campanha-ativa). A última resposta fica na sessão do navegador para a página
  // seguinte já abrir com o tema, sem piscar; o servidor é consultado de novo a cada página.
  const CHAVE_CAMPANHA = 'riff_campanha';
  const campanhaValida = c => !!c && new Date(c.fim).getTime() > Date.now();
  let relogioCampanha;
  try {
    if (campanhaValida(JSON.parse(sessionStorage.getItem(CHAVE_CAMPANHA)))) document.documentElement.classList.add('rs-campanha-ativa');
  } catch (e) { /* sem acesso ao armazenamento: o tema entra quando a API responder */ }

  function aplicarCampanha(c) {
    const ativa = campanhaValida(c);
    document.documentElement.classList.toggle('rs-campanha-ativa', ativa);
    try { ativa ? sessionStorage.setItem(CHAVE_CAMPANHA, JSON.stringify(c)) : sessionStorage.removeItem(CHAVE_CAMPANHA); } catch (e) { /* ignora */ }
    clearInterval(relogioCampanha);
    $('.rs-campanha-faixa').remove();
    const $linkMenu = $('#rs-menu .nav-link[data-campanha], #rs-menu .nav-link[href="produtos.html?promocao=1"]').first();
    if (!ativa) {
      $linkMenu.filter('[data-campanha]').removeAttr('data-campanha').removeClass('rs-nav-campanha').attr('href', 'produtos.html?promocao=1').text('Promoções');
      $(document).trigger('layout:alterado');
      return;
    }
    const link = `campanha.html?slug=${encodeURIComponent(c.slug)}`;
    const percentual = String(c.percentual).replace('.', ',');
    $(`<a class="rs-campanha-faixa" href="${link}" aria-label="${esc(c.nome)}: ${percentual}% de desconto em toda a loja. Ver ofertas">
        <span class="nome"><i class="bi bi-lightning-charge-fill" aria-hidden="true"></i> ${esc(c.selo)}</span>
        <span class="oferta"><strong>${percentual}% OFF</strong><span class="alcance"> em toda a loja</span></span>
        <span class="relogio" aria-hidden="true"><span class="rotulo">termina em </span><span data-relogio></span></span>
        <span class="chamada">Ver ofertas <i class="bi bi-arrow-right" aria-hidden="true"></i></span>
      </a>`).insertBefore('#topo');
    // O link "Promoções" do menu passa a levar à campanha.
    $linkMenu.attr({ href: link, 'data-campanha': c.slug }).addClass('rs-nav-campanha').html(`<i class="bi bi-lightning-charge-fill me-1" aria-hidden="true"></i>${esc(c.selo)}`);
    const tique = () => {
      const t = partesTempo(c.fim);
      if (t.ms <= 0) { aplicarCampanha(null); return; }
      $('.rs-campanha-faixa [data-relogio]').text(`${t.dias > 0 ? `${t.dias}d ` : ''}${dois(t.horas)}:${dois(t.minutos)}:${dois(t.segundos)}`);
    };
    relogioCampanha = setInterval(tique, 1000);
    tique();
    // A faixa muda a altura do topo: a página inicial recalcula a altura do banner.
    $(document).trigger('layout:alterado');
  }
  function iniciarCampanha() {
    if (!$('#topo').length || document.body.dataset.pagina === 'admin') { document.documentElement.classList.remove('rs-campanha-ativa'); return; }
    api('GET', '/api/campanha-destaque').then(aplicarCampanha).catch(() => aplicarCampanha(null));
  }

  // ------------------------------------------------------------------ Inicialização
  $(function () {
    if ($('#topo').length) montarCabecalho();
    iniciarCampanha();
    if ($('#rodape').length) montarRodape();
    avisoCookies();
    botaoWhatsapp();
    aplicarFotos();
    revelarAoRolar();
    sessaoPronta.then(u => {
      conferirCarrinhoAoAbrir(u);
      if (u) mesclarFavoritos(u);
    });
    // sincroniza o carrinho e os favoritos entre abas abertas
    window.addEventListener('storage', e => {
      if (e.key === CHAVE_CARRINHO) { atualizarBadge(true); $(document).trigger('carrinho:alterado'); }
      if (e.key === CHAVE_FAVORITOS) { atualizarFavoritos(); $(document).trigger('favoritos:alterado'); }
    });
  });

  // ------------------------------------------------------------------ Aviso de cookies (LGPD)
  // A loja usa só cookies e armazenamento essenciais (sessão de login, carrinho, favoritos e
  // vistos recentemente). O aviso informa isso uma vez; o "Entendi" fica guardado no navegador.
  const CHAVE_COOKIES = 'riff_cookies_ok';
  function avisoCookies() {
    let aceito = false;
    try { aceito = localStorage.getItem(CHAVE_COOKIES) === '1'; } catch (e) { aceito = true; }
    if (aceito || $('body').data('pagina') === 'admin') return;
    const $aviso = $(`
      <section class="rs-cookies" role="region" aria-label="Aviso de cookies">
        <i class="bi bi-shield-check" aria-hidden="true"></i>
        <p class="mb-0">Usamos cookies essenciais para manter seu login e salvar o carrinho e os favoritos neste navegador. Não usamos cookies de propaganda.
          <a href="privacidade.html">Política de privacidade</a>.</p>
        <button type="button" class="btn btn-rs btn-sm">Entendi</button>
      </section>`).appendTo('body');
    $('body').addClass('com-aviso-cookies');
    $aviso.find('button').on('click', () => {
      try { localStorage.setItem(CHAVE_COOKIES, '1'); } catch (e) { /* navegador sem armazenamento: só fecha */ }
      $aviso.remove();
      $('body').removeClass('com-aviso-cookies');
    });
  }

  // ------------------------------------------------------------------ Botão flutuante de WhatsApp
  // Usa o número cadastrado nas configurações do painel. Fica fora do painel e da finalização da compra,
  // onde atrapalharia o preenchimento do formulário.
  function botaoWhatsapp() {
    if (['admin', 'checkout', 'login', 'recuperar'].includes($('body').data('pagina'))) return;
    configuracoes.then(c => {
      const numero = c && c.whatsapp ? String(c.whatsapp).replace(/\D/g, '') : '';
      if (numero.length < 10) return;
      const texto = encodeURIComponent('Olá! Vim pelo site da Riff Store e tenho uma dúvida.');
      $(`<a class="rs-whatsapp" href="https://wa.me/55${numero}?text=${texto}" target="_blank" rel="noopener" aria-label="Falar com a Riff Store pelo WhatsApp (abre em nova aba)">
           <i class="bi bi-whatsapp" aria-hidden="true"></i><span class="rs-whatsapp-texto">Fale conosco</span>
         </a>`).appendTo('body');
    });
  }

  // ------------------------------------------------------------------ Janela de confirmação
  // Substitui o confirm() do navegador por um modal no visual da loja. Devolve uma Promise:
  // true quando a pessoa confirma e false quando cancela, fecha no X, aperta Esc ou clica fora.
  // Uso: if (!(await confirmar({ titulo, mensagem, botao: 'Excluir' }))) return;
  function confirmar({ titulo = 'Confirmar', mensagem = '', botao = 'Confirmar', perigo = true } = {}) {
    let $m = $('#rs-confirmar');
    if (!$m.length) {
      $m = $(`
        <div class="modal fade rs-confirmar" id="rs-confirmar" tabindex="-1" aria-labelledby="rs-confirmar-titulo" aria-describedby="rs-confirmar-texto" aria-hidden="true">
          <div class="modal-dialog modal-dialog-centered">
            <div class="modal-content">
              <div class="modal-body text-center p-4">
                <div class="rs-confirmar-icone" aria-hidden="true"><i class="bi"></i></div>
                <h2 class="h3 mb-2" id="rs-confirmar-titulo"></h2>
                <p class="text-secondary mb-0" id="rs-confirmar-texto"></p>
              </div>
              <div class="modal-footer justify-content-center border-0 pt-0 pb-4 gap-2">
                <button type="button" class="btn btn-rs-sec" data-bs-dismiss="modal">Cancelar</button>
                <button type="button" class="btn" data-confirmar></button>
              </div>
            </div>
          </div>
        </div>`).appendTo('body');
    }
    // Texto entra com .text(): o conteúdo vindo do banco (ex.: nome do produto) nunca vira HTML.
    $m.find('#rs-confirmar-titulo').text(titulo);
    $m.find('#rs-confirmar-texto').text(mensagem);
    $m.find('.rs-confirmar-icone').toggleClass('perigo', perigo)
      .find('i').attr('class', `bi ${perigo ? 'bi-exclamation-triangle' : 'bi-question-circle'}`);
    const $ok = $m.find('[data-confirmar]').text(botao).attr('class', 'btn btn-rs');
    const modal = bootstrap.Modal.getOrCreateInstance($m[0]);
    return new Promise(resolve => {
      let resposta = false;
      $ok.off('click').on('click', () => { resposta = true; modal.hide(); });
      $m.off('hidden.bs.modal').one('hidden.bs.modal', () => resolve(resposta));
      // O foco começa em "Cancelar": Enter por engano não exclui nada.
      $m.off('shown.bs.modal').one('shown.bs.modal', () => $m.find('[data-bs-dismiss]').trigger('focus'));
      modal.show();
    });
  }

  // API pública usada pelos scripts de cada página
  window.RS = {
    confirmar,
    api, moeda, data, dataHora, esc, parametro, aviso, carrinho, favoritos, botaoFavorito, atualizarFavoritos, cupom, cep, calcularCarrinho, sincronizarCarrinho,
    estrelas, selos, estoqueDe, parcelas, linhaDoTempoPedido, linhasPromocoes, dicaProgressivo, voarParaCarrinho, cardProduto, blocoPreco, esqueletosCards, abrirVisualizacao, registrarProdutos, montarContagem, atualizarContagensMini,
    mostrarErros, limparErros, regex, cpfValido, sessao: () => sessaoPronta, exigirLogin, configuracoes: () => configuracoes,
    aplicarFotos, carregarFoto, paginaAtual
  };
})(jQuery);
