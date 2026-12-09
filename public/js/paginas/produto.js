/* Controlador da página produto.html.
 * O slug da URL seleciona os detalhes do produto na API.
 * A página coordena galeria (zoom, deslize e tela cheia), tamanhos, quantidade, avise-me,
 * frete por CEP, avaliações com filtro, compre junto, relacionados e vistos recentemente.
 * O estoque disponível considera também o que o usuário já colocou no carrinho.
 * Título, descrição, Open Graph e JSON-LD já chegam prontos do servidor (src/rotas/paginas.js).
 */
$(function () {
  const { api, esc, moeda, data, parametro, estrelas, carrinho, estoqueDe, montarContagem, cardProduto, registrarProdutos, aviso } = RS;
  const slug = parametro('slug');
  const CHAVE_VISTOS = 'riff_vistos';
  let produto = null;
  let fotoAtual = 0;
  let filtroNota = 0;
  let avaliacoes = [];
  let minhaAvaliacao = null;

  if (!slug) return mostrarErro();

  function mostrarErro() {
    $('#produto-carregando').remove();
    $('#produto-erro').prop('hidden', false);
  }

  function carregar() {
    // Uma resposta reúne produto, avaliações, relacionados, compre junto e vendas recentes.
    return api('GET', `/api/produtos/${encodeURIComponent(slug)}`).then(r => {
      produto = r.produto;
      montarProduto(r.produto, r.vendidos30);
      montarAvaliacoes(r);
      montarKits(r.kits || []);
      montarCompreJunto(r.compreJunto || []);
      montarRelacionados(r.relacionados);
      registrarVisto(r.produto.id);
      montarVistos(r.produto.id);
    }).catch(mostrarErro);
  }

  // ------------------------------------------------------------------ Produto
  // Usa o resultado da API para preencher textos, preços, imagens e controles de compra.
  function montarProduto(p, vendidos30) {
    document.title = `${p.nome} | Riff Store`;
    $('#trilha').append(`
      <li class="breadcrumb-item"><a href="produtos.html?categoria=${esc(p.categoria.slug)}">${esc(p.categoria.nome)}</a></li>
      <li class="breadcrumb-item active" aria-current="page">${esc(p.nome)}</li>`);

    $('#produto-banda').text(p.banda).attr('href', p.banda === 'Riff Store' ? 'produtos.html' : `produtos.html?bandas=${encodeURIComponent(p.banda)}`);
    $('#produto-nome').text(p.nome);
    $('#produto-selos').html(RS.selos(p, { soSelos: true }));
    $('#produto-nota').html(p.totalAvaliacoes
      ? `${estrelas(p.mediaNotas)} <span class="small text-decoration-underline">${p.totalAvaliacoes} ${p.totalAvaliacoes === 1 ? 'avaliação' : 'avaliações'}</span>`
      : '<span class="small text-secondary"><i class="bi bi-star me-1"></i>Ainda sem avaliações</span>');

    $('#produto-preco').text(moeda(p.precoFinal));
    // Cashback: o percentual é uma regra do painel; o valor exato sai no carrinho, depois dos descontos.
    RS.configuracoes().then(c => {
      const percentual = Number(String((c && c.cashback_percentual) || 0).replace(',', '.'));
      if (!(percentual > 0) || p.estoque <= 0) return;
      $('#produto-cashback').prop('hidden', false).html(`<i class="bi bi-cash-coin" aria-hidden="true"></i> Ganhe até <strong>${moeda(Math.round(p.precoFinal * percentual / 100 * 100) / 100)}</strong> de cashback (${String(percentual).replace('.', ',')}%) para a próxima compra`);
    });
    // Pix e parcelamento calculados pelo servidor, com as regras do painel
    $('#produto-parcelas').html(`<strong class="text-success">${moeda(p.precoPix)} no Pix</strong> (${p.descontoPix}% de desconto)${p.parcelamento ? ` · ou ${p.parcelamento.n}x de ${moeda(p.parcelamento.valor)} sem juros` : ''}`);
    if (p.precoOriginal) {
      $('#produto-preco-antigo').text(moeda(p.precoOriginal));
      $('#produto-desconto').text(`-${p.descontoPercentual}%`).prop('hidden', false);
      $('#produto-oferta').prop('hidden', false);
      // Preço vindo de uma campanha (ex.: Semana do CD): o quadro mostra o nome dela.
      if (p.campanha) $('#oferta-titulo').html(`<i class="bi bi-megaphone"></i> ${esc(p.campanha.nome)}: ${p.campanha.percentual}% off`);
      // quando a oferta expira, recarrega para mostrar o preço normal
      montarContagem($('#produto-contagem'), p.promocaoFim, () => {
        aviso('Esta oferta acabou de expirar.', 'info');
        setTimeout(() => location.reload(), 1500);
      });
    }
    // Dado real (itens vendidos em 30 dias); o servidor só envia a partir de um mínimo.
    if (vendidos30) $('#produto-vendidos').html(`<i class="bi bi-graph-up-arrow me-1" aria-hidden="true"></i>Vendido ${vendidos30} vezes nos últimos 30 dias`).prop('hidden', false);

    montarGaleria(p);

    $('#bloco-tamanhos').prop('hidden', !p.temTamanhos);
    // Um botão por tamanho cadastrado; o esgotado fica desabilitado e riscado.
    $('#tamanhos').html(p.variacoes.map(v => {
      const id = `tam-${v.tamanho.toLowerCase()}`;
      const esgotado = v.estoque <= 0;
      return `<input type="radio" class="btn-check" name="tamanho" id="${id}" value="${esc(v.tamanho)}"${esgotado ? ' disabled' : ''}>
        <label for="${id}"${esgotado ? ' title="Esgotado neste tamanho"' : ''}>${esc(v.tamanho)}${esgotado ? '<span class="visually-hidden"> (esgotado)</span>' : ''}</label>`;
    }).join(''));
    $('#produto-descricao').text(p.descricao);
    $('#produto-detalhes').html((p.detalhes || '').split('\n').filter(Boolean).map(d => `<li class="mb-1">${esc(d)}</li>`).join('') || '<li>Sem informações adicionais.</li>');

    if (p.faixas.length) {
      // O texto de cada faixa é escapado antes de entrar no HTML; produtos sem faixas mantêm a aba oculta.
      $('#item-aba-faixas').prop('hidden', false);
      $('#produto-faixas').html(p.faixas.map(f => `<li>${esc(f)}</li>`).join(''));
    }
    atualizarEstoque();
    montarAviseMe();
    $('#area-favorito').replaceWith(RS.botaoFavorito(p, 'rs-produto-favorito'));
    $('#cep-produto').val(RS.cep.atual());
    if (RS.cep.atual()) calcularFreteProduto();
    prepararBarraCompra(p);

    $('#produto-carregando').remove();
    $('#produto').prop('hidden', false);
    if (location.hash === '#comprar') $('#comprar')[0].scrollIntoView({ behavior: 'smooth' });
  }

  // ------------------------------------------------------------------ Galeria
  const nomesVista = p => (p.temTamanhos ? ['camiseta', 'arte da estampa', 'na arara'] : ['produto', 'capa do álbum', 'ambiente']);
  const nomeFoto = i => nomesVista(produto)[i] || `imagem ${i + 1}`;

  function montarGaleria(p) {
    const varias = p.galeria.length > 1;
    $('#miniaturas').html(p.galeria.map((src, i) => `
      <button type="button" class="${i === 0 ? 'ativo' : ''}" data-foto="${i}" aria-label="Ver ${esc(nomeFoto(i))}" aria-pressed="${i === 0}">
        <img src="${esc(src)}" alt="" width="84" height="84" loading="lazy">
      </button>`).join(''));
    $('#galeria-principal [data-galeria]').prop('hidden', !varias);
    mostrarFoto(0, false);
  }

  function mostrarFoto(i, animar = true) {
    const total = produto.galeria.length;
    fotoAtual = (i + total) % total;
    const $img = $('#imagem-principal');
    const trocar = () => $img.attr({ src: produto.galeria[fotoAtual], alt: `${produto.nome} – ${nomeFoto(fotoAtual)}` }).css('opacity', 1);
    if (animar && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) { $img.css('opacity', 0); setTimeout(trocar, 150); } else trocar();
    $('#miniaturas button').removeClass('ativo').attr('aria-pressed', 'false').eq(fotoAtual).addClass('ativo').attr('aria-pressed', 'true');
    $('#galeria-contador').text(total > 1 ? `${fotoAtual + 1} / ${total}` : '');
    if ($('#lightbox').hasClass('show')) mostrarNoLightbox();
  }

  $('#miniaturas').on('click', 'button', function () { mostrarFoto(Number($(this).data('foto'))); });
  $('#galeria-principal').on('click', '[data-galeria]', function (e) { e.stopPropagation(); mostrarFoto(fotoAtual + Number($(this).data('galeria'))); });

  // Zoom com o mouse: a foto acompanha o ponteiro (só em telas com mouse).
  const temMouse = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  $('#galeria-principal')
    .on('mouseenter', function () { if (temMouse) $(this).addClass('zoom'); })
    .on('mousemove', function (e) {
      if (!$(this).hasClass('zoom')) return;
      const o = $(this).offset();
      const x = ((e.pageX - o.left) / $(this).width()) * 100;
      const y = ((e.pageY - o.top) / $(this).height()) * 100;
      $('#imagem-principal').css('transform-origin', `${x}% ${y}%`);
    })
    .on('mouseleave', function () { $(this).removeClass('zoom'); $('#imagem-principal').css('transform-origin', 'center'); })
    .on('click', function (e) { if (!$(e.target).closest('button').length && !deslizou) abrirLightbox(); });
  $('#btn-ampliar').on('click', e => { e.stopPropagation(); abrirLightbox(); });

  // Deslizar com o dedo troca de foto (na página e na tela cheia).
  let deslizou = false;
  function ativarDeslize($alvo) {
    let inicio = null;
    $alvo.on('pointerdown', e => { if (e.pointerType !== 'mouse') inicio = { x: e.clientX, y: e.clientY }; deslizou = false; })
      .on('pointerup pointercancel', e => {
        if (!inicio) return;
        const dx = e.clientX - inicio.x;
        const dy = e.clientY - inicio.y;
        inicio = null;
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
          deslizou = true;
          mostrarFoto(fotoAtual + (dx < 0 ? 1 : -1));
          setTimeout(() => { deslizou = false; }, 50);
        }
      });
  }
  ativarDeslize($('#galeria-principal'));
  ativarDeslize($('#lightbox .modal-body'));

  // Tela cheia: setas na tela e no teclado; Esc fecha (Bootstrap) e o foco volta ao botão de ampliar.
  const lightbox = new bootstrap.Modal('#lightbox');
  let voltarFocoPara = null;
  function mostrarNoLightbox() {
    const total = produto.galeria.length;
    $('#lightbox-img').attr({ src: produto.galeria[fotoAtual], alt: `${produto.nome} – ${nomeFoto(fotoAtual)}` });
    $('#lightbox-titulo').text(produto.nome);
    $('#lightbox-contador').text(total > 1 ? `Foto ${fotoAtual + 1} de ${total}` : '');
    $('#lightbox [data-lightbox]').prop('hidden', total < 2);
  }
  function abrirLightbox() {
    voltarFocoPara = document.activeElement && document.activeElement !== document.body ? document.activeElement : document.querySelector('#btn-ampliar');
    mostrarNoLightbox();
    lightbox.show();
  }
  $('#lightbox').on('click', '[data-lightbox]', function () { mostrarFoto(fotoAtual + Number($(this).data('lightbox'))); })
    .on('keydown', e => {
      if (e.key === 'ArrowRight') { e.preventDefault(); mostrarFoto(fotoAtual + 1); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); mostrarFoto(fotoAtual - 1); }
    })
    .on('hidden.bs.modal', () => { if (voltarFocoPara && voltarFocoPara.isConnected) voltarFocoPara.focus(); });

  // ------------------------------------------------------------------ Estoque e compra
  const tamanhoEscolhido = () => (produto.temTamanhos ? $('#tamanhos input:checked').val() || null : null);

  // Quantidade já colocada no carrinho para o mesmo produto e tamanho
  function noCarrinho(tamanho) {
    const chave = carrinho.chave(produto.id, tamanho);
    return carrinho.itens().filter(i => i.chave === chave).reduce((s, i) => s + i.quantidade, 0);
  }

  // Estoque livre para a escolha atual. Vestuário sem tamanho escolhido: o maior entre os tamanhos.
  function disponivel() {
    const tamanho = tamanhoEscolhido();
    if (produto.temTamanhos && !tamanho) {
      return Math.max(0, ...produto.variacoes.map(v => v.estoque - noCarrinho(v.tamanho)));
    }
    return Math.max(0, estoqueDe(produto, tamanho) - noCarrinho(tamanho));
  }

  // A mensagem usa o estoque real do banco (do tamanho escolhido, no vestuário).
  function atualizarEstoque() {
    const tamanho = tamanhoEscolhido();
    const livre = disponivel();
    const $btn = $('#btn-adicionar');
    const $info = $('#produto-estoque');
    const noTamanho = tamanho ? ` no tamanho ${esc(tamanho)}` : '';
    if (produto.estoque <= 0) {
      $btn.prop('disabled', true).html('<i class="bi bi-x-circle me-2"></i>Esgotado');
      $info.html('<span class="text-secondary">Produto esgotado no momento.</span>');
    } else if (livre <= 0) {
      $btn.prop('disabled', true).html('<i class="bi bi-check2 me-2"></i>Todo o estoque já está no carrinho');
      $info.html(`<a href="carrinho.html">Todo o estoque${noTamanho} já está no seu carrinho. Ir para o carrinho →</a>`);
    } else if (produto.temTamanhos && !tamanho) {
      $btn.prop('disabled', false).html('<i class="bi bi-bag-plus me-2"></i>Adicionar ao carrinho');
      $info.html('<span class="text-secondary"><i class="bi bi-rulers"></i> Escolha um tamanho para ver a disponibilidade.</span>');
    } else {
      const estoque = estoqueDe(produto, tamanho);
      $btn.prop('disabled', false).html('<i class="bi bi-bag-plus me-2"></i>Adicionar ao carrinho');
      $info.html(estoque <= 5
        ? `<span class="rs-estoque-baixo"><i class="bi bi-fire"></i> Últimas ${estoque} ${estoque === 1 ? 'unidade' : 'unidades'}${noTamanho}.</span>`
        : `<span class="text-success"><i class="bi bi-check-circle"></i> Em estoque${noTamanho}: ${estoque} unidades disponíveis.</span>`);
    }
    $('#quantidade').attr('max', Math.max(1, Math.min(livre, 10)));
    ajustarQtd(0);
    $('#barra-compra-btn').prop('disabled', produto.estoque <= 0 || livre <= 0);
  }

  function ajustarQtd(delta) {
    const $q = $('#quantidade');
    const max = Number($q.attr('max')) || 1;
    let v = (parseInt($q.val(), 10) || 1) + delta;
    v = Math.max(1, Math.min(v, max));
    $q.val(v);
    $('[data-qtd="-1"]').prop('disabled', v <= 1);
    $('[data-qtd="1"]').prop('disabled', v >= max);
  }

  $('[data-qtd]').on('click', function () { ajustarQtd(Number($(this).data('qtd'))); });
  $('#quantidade').on('change', () => ajustarQtd(0));
  $('#tamanhos').on('change', 'input', () => { $('#tamanhos').removeClass('invalido'); $('#erro-tamanho').hide(); atualizarEstoque(); });

  // Sem tamanho escolhido: mostra o erro e leva o foco para os tamanhos.
  function exigirTamanho() {
    if (!produto.temTamanhos || tamanhoEscolhido()) return true;
    $('#tamanhos').addClass('invalido');
    $('#erro-tamanho').show();
    $('#bloco-tamanhos')[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('#tamanhos input:enabled').first().trigger('focus');
    return false;
  }

  $('#form-compra').on('submit', function (e) {
    e.preventDefault();
    if (!produto || !exigirTamanho()) return;
    if (carrinho.adicionar(produto, parseInt($('#quantidade').val(), 10) || 1, tamanhoEscolhido(), { origem: document.querySelector('#imagem-principal'), gatilho: document.querySelector('#btn-adicionar') })) {
      $('#quantidade').val(1);
    }
  });
  $(document).on('carrinho:alterado', () => produto && atualizarEstoque());

  // ------------------------------------------------------------------ Avise-me
  // Produto esgotado: formulário completo. Vestuário com algum tamanho esgotado: link para pedir o aviso.
  function montarAviseMe() {
    const esgotados = produto.variacoes.filter(v => v.estoque <= 0).map(v => v.tamanho);
    const tudoEsgotado = produto.estoque <= 0;
    if (!tudoEsgotado && !esgotados.length) { $('#area-avise-me').empty(); return; }
    const opcoesTamanho = (tudoEsgotado ? produto.variacoes.map(v => v.tamanho) : esgotados)
      .map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
    const formulario = `
      <form class="rs-avise-me" id="form-avise-me" novalidate>
        <p class="fw-semibold mb-1"><i class="bi bi-bell me-1" aria-hidden="true"></i>Avise-me quando chegar</p>
        <p class="small text-secondary mb-2">Deixe seu e-mail e avisamos quando ${tudoEsgotado ? 'o produto' : 'o tamanho'} voltar ao estoque.</p>
        <div class="row g-2">
          ${produto.temTamanhos ? `<div class="col-4"><label class="visually-hidden" for="avise-tamanho">Tamanho</label><select class="form-select" id="avise-tamanho" name="tamanho">${opcoesTamanho}</select><div class="invalid-feedback"></div></div>` : ''}
          <div class="${produto.temTamanhos ? 'col-8' : 'col-12'}"><label class="visually-hidden" for="avise-email">Seu e-mail</label><input type="email" class="form-control" id="avise-email" name="email" placeholder="seu@email.com" autocomplete="email" required><div class="invalid-feedback"></div></div>
          <div class="col-12"><button type="submit" class="btn btn-rs-sec w-100">Quero ser avisado</button></div>
        </div>
      </form>`;
    $('#area-avise-me').html(tudoEsgotado ? formulario : `
      <button type="button" class="btn btn-link btn-sm px-0" data-bs-toggle="collapse" data-bs-target="#avise-tamanhos" aria-expanded="false" aria-controls="avise-tamanhos">
        <i class="bi bi-bell me-1" aria-hidden="true"></i>Seu tamanho (${esgotados.map(esc).join(', ')}) esgotou? Peça um aviso
      </button>
      <div class="collapse mt-2" id="avise-tamanhos">${formulario}</div>`);
    RS.sessao().then(u => { if (u) $('#avise-email').val(u.email); });
  }

  $(document).on('submit', '#form-avise-me', function (e) {
    e.preventDefault();
    const $f = $(this);
    RS.limparErros($f);
    const dados = { produtoId: produto.id, email: $('#avise-email').val().trim(), tamanho: $('#avise-tamanho').val() || '' };
    if (!RS.regex.email.test(dados.email)) return RS.mostrarErros($f, { email: 'Informe um e-mail válido.' });
    const $btn = $f.find('button[type="submit"]').prop('disabled', true);
    api('POST', '/api/avise-me', dados)
      .then(r => $f.html(`<p class="mb-0 small" role="status"><i class="bi bi-check-circle-fill text-success me-1" aria-hidden="true"></i>${esc(r.mensagem)}</p>`))
      .catch(err => { $btn.prop('disabled', false); Object.keys(err.campos).length ? RS.mostrarErros($f, err.campos) : aviso(err.erro, 'erro'); });
  });

  // ------------------------------------------------------------------ Frete por CEP
  // Valor e prazo vêm do servidor (regra por UF). O CEP fica guardado para o carrinho.
  function calcularFreteProduto() {
    const cep = $('#cep-produto').val().trim();
    const erro = msg => { $('#cep-produto').toggleClass('is-invalid', !!msg); $('#cep-produto-erro').text(msg || '').prop('hidden', !msg); };
    if (!RS.regex.cep.test(cep)) { erro('Digite um CEP com 8 números.'); return; }
    erro('');
    RS.cep.salvar(cep);
    $('#frete-resultado').html('<span class="spinner-border spinner-border-sm me-1" aria-hidden="true"></span> Calculando...');
    api('GET', '/api/frete', { cep, subtotal: produto.precoFinal })
      .then(f => {
        const de = RS.data(f.previsao.de).slice(0, 5);
        const ate = RS.data(f.previsao.ate).slice(0, 5);
        $('#frete-resultado').html(`
          <div class="rs-frete-opcao"><span><strong>Entrega para ${esc(f.uf)}</strong><br><span class="text-secondary">${f.prazo.min} a ${f.prazo.max} dias úteis · entre ${de} e ${ate}</span></span>
            <strong>${f.valor ? moeda(f.valor) : '<span class="text-success">Grátis</span>'}</strong></div>
          ${f.gratis ? '' : '<p class="text-secondary mt-1 mb-0">Frete grátis em compras a partir de R$ 299,00 em produtos.</p>'}`);
      })
      .catch(err => { $('#frete-resultado').empty(); erro(err.erro); });
  }
  $('#form-frete').on('submit', e => { e.preventDefault(); calcularFreteProduto(); });

  // ------------------------------------------------------------------ Avaliações
  // Calcula a distribuição das notas; cada barra é um botão que filtra a lista por nota.
  function montarAvaliacoes(r) {
    avaliacoes = r.avaliacoes;
    filtroNota = 0;
    const lista = avaliacoes;
    $('#qtd-avaliacoes').text(lista.length);
    const media = lista.length ? lista.reduce((s, a) => s + a.nota, 0) / lista.length : null;
    $('#nota-media').text(media ? media.toFixed(1).replace('.', ',') : '–');
    $('#nota-estrelas').html(media ? estrelas(media) : estrelas(0));
    $('#nota-total').text(lista.length ? `${lista.length} ${lista.length === 1 ? 'avaliação' : 'avaliações'}` : 'Nenhuma avaliação ainda');
    $('#nota-barras').html([5, 4, 3, 2, 1].map(n => {
      const qtd = lista.filter(a => a.nota === n).length;
      const pct = lista.length ? (qtd / lista.length) * 100 : 0;
      return `<button type="button" class="rs-filtro-nota mb-1" data-filtro-nota="${n}" aria-pressed="false" ${qtd ? '' : 'disabled'}
          aria-label="${n} ${n === 1 ? 'estrela' : 'estrelas'}: ${qtd} ${qtd === 1 ? 'avaliação' : 'avaliações'}. Mostrar só estas">
        <span style="width:14px">${n}</span><i class="bi bi-star-fill text-warning small" aria-hidden="true"></i>
        <span class="rs-barra-nota flex-grow-1" aria-hidden="true"><span style="display:block;height:100%;width:${pct}%;background:var(--rs-dourado)"></span></span><span class="text-secondary" style="width:18px">${qtd}</span>
      </button>`;
    }).join(''));
    desenharAvaliacoes();

    minhaAvaliacao = r.minhaAvaliacao;
    RS.sessao().then(u => {
      if (minhaAvaliacao) {
        mostrarMinhaAvaliacao();
      } else if (r.podeAvaliar) {
        $('#area-avaliar').html(formAvaliacao(null));
      } else if (!u) {
        $('#area-avaliar').html('<p class="small text-secondary text-center"><a href="login.html?voltar=' + encodeURIComponent(RS.paginaAtual() + location.search) + '">Entre na sua conta</a> para avaliar produtos que você comprou.</p>');
      } else {
        $('#area-avaliar').html('<p class="small text-secondary text-center">Apenas clientes que compraram este produto podem avaliá-lo (uma avaliação por cliente).</p>');
      }
    });
  }

  // Formulário de avaliação: vazio para avaliar, preenchido (a) para editar a própria avaliação.
  function formAvaliacao(a) {
    return `
      <form class="rs-painel" id="form-avaliacao" novalidate ${a ? `data-editar="${a.id}"` : ''}>
        <h2 class="h3">${a ? 'Editar sua avaliação' : 'Avalie este produto'}</h2>
        <fieldset class="mb-3">
          <legend class="form-label">Sua nota</legend>
          <div class="rs-escolher-nota">
            ${[5, 4, 3, 2, 1].map(n => `<input type="radio" name="nota" id="nota-${n}" value="${n}" ${a && a.nota === n ? 'checked' : ''}><label for="nota-${n}" title="${n} estrela(s)"><i class="bi bi-star-fill"></i><span class="visually-hidden">${n} estrela(s)</span></label>`).join('')}
          </div>
          <div class="invalid-feedback">Escolha uma nota.</div>
        </fieldset>
        <div class="mb-3">
          <label for="comentario" class="form-label">Comentário</label>
          <textarea class="form-control" id="comentario" name="comentario" rows="4" maxlength="1000" placeholder="O que você achou do produto?" required>${a ? esc(a.comentario) : ''}</textarea>
          <div class="invalid-feedback"></div>
        </div>
        <button class="btn btn-rs w-100" type="submit">${a ? 'Salvar alterações' : 'Enviar avaliação'}</button>
        ${a ? '<button class="btn btn-rs-sec w-100 mt-2" type="button" data-cancelar-edicao>Cancelar</button>' : ''}
      </form>`;
  }

  // A avaliação do próprio cliente, com os botões de editar e excluir.
  function mostrarMinhaAvaliacao() {
    const a = minhaAvaliacao;
    $('#area-avaliar').html(`
      <div class="rs-painel">
        <h2 class="h3">Sua avaliação</h2>
        ${estrelas(a.nota)}
        <p class="mt-2 mb-1" style="white-space:pre-line">${esc(a.comentario)}</p>
        <small class="text-secondary d-block mb-3">${data(a.data)}${a.visivel ? '' : ' · <span class="text-danger">ocultada pela loja</span>'}</small>
        <div class="d-flex gap-2">
          <button class="btn btn-rs-sec flex-grow-1" type="button" data-editar-avaliacao><i class="bi bi-pencil me-1" aria-hidden="true"></i>Editar</button>
          <button class="btn btn-outline-danger" type="button" data-excluir-avaliacao><i class="bi bi-trash3 me-1" aria-hidden="true"></i>Excluir</button>
        </div>
      </div>`);
  }
  // Recarrega o produto: a lista, a média e a área "Sua avaliação" refletem a mudança.
  const recarregarAvaliacoes = () => api('GET', `/api/produtos/${encodeURIComponent(slug)}`).then(montarAvaliacoes);
  $(document).on('click', '[data-editar-avaliacao]', () => { $('#area-avaliar').html(formAvaliacao(minhaAvaliacao)); $('#comentario').trigger('focus'); });
  $(document).on('click', '[data-cancelar-edicao]', mostrarMinhaAvaliacao);
  $(document).on('click', '[data-excluir-avaliacao]', async () => {
    if (!(await RS.confirmar({ titulo: 'Excluir sua avaliação?', mensagem: 'Ela sai da página do produto. Você pode avaliar de novo depois.', botao: 'Excluir' }))) return;
    api('DELETE', `/api/avaliacoes/${minhaAvaliacao.id}`)
      .then(r => { aviso(r.mensagem, 'sucesso'); return recarregarAvaliacoes(); })
      .catch(err => aviso(err.erro, 'erro'));
  });

  // Todas as avaliações vêm de clientes que compraram o produto (o servidor exige a compra).
  function desenharAvaliacoes() {
    const lista = filtroNota ? avaliacoes.filter(a => a.nota === filtroNota) : avaliacoes;
    $('[data-filtro-nota]').each(function () { $(this).attr('aria-pressed', Number($(this).data('filtroNota')) === filtroNota); });
    $('#filtro-ativo').html(filtroNota
      ? `Mostrando ${lista.length} ${lista.length === 1 ? 'avaliação' : 'avaliações'} com ${filtroNota} ${filtroNota === 1 ? 'estrela' : 'estrelas'}. <button type="button" class="btn btn-link btn-sm p-0 align-baseline" data-filtro-nota="0">Ver todas</button>`
      : '');
    $('#lista-avaliacoes').html(lista.length ? lista.map(a => `
      <article class="rs-avaliacao">
        <div class="d-flex justify-content-between align-items-start gap-3 mb-2">
          <div class="d-flex align-items-center gap-2">
            <span class="rs-avatar">${esc(a.autor[0])}</span>
            <div><strong class="d-block">${esc(a.autor)}</strong><span class="small text-success"><i class="bi bi-patch-check-fill"></i> Compra verificada</span></div>
          </div>
          <small class="text-secondary">${data(a.data)}</small>
        </div>
        ${estrelas(a.nota)}
        <p class="mt-2 mb-0">${esc(a.comentario)}</p>
      </article>`).join('')
      : '<div class="rs-vazio py-4"><i class="bi bi-chat-square-quote" aria-hidden="true"></i><p class="text-secondary mt-2">Este produto ainda não foi avaliado.</p></div>');
  }
  $(document).on('click', '[data-filtro-nota]', function () {
    const nota = Number($(this).data('filtroNota'));
    filtroNota = filtroNota === nota ? 0 : nota;
    desenharAvaliacoes();
  });

  $(document).on('submit', '#form-avaliacao', function (e) {
    e.preventDefault();
    const $f = $(this);
    const nota = $f.find('input[name="nota"]:checked').val();
    const comentario = $f.find('#comentario').val().trim();
    const erros = {};
    if (!nota) erros.nota = 'Escolha uma nota de 1 a 5.';
    if (comentario.length < 10) erros.comentario = 'Escreva pelo menos 10 caracteres.';
    if (Object.keys(erros).length) {
      RS.mostrarErros($f, erros);
      if (erros.nota) $f.find('fieldset .invalid-feedback').text(erros.nota).show();
      return;
    }
    const $btn = $f.find('button[type="submit"]').prop('disabled', true);
    const editar = $f.data('editar');
    (editar
      ? api('PUT', `/api/avaliacoes/${editar}`, { nota, comentario })
      : api('POST', `/api/produtos/${produto.id}/avaliacoes`, { nota, comentario }))
      .then(r => { aviso(r.mensagem, 'sucesso'); return recarregarAvaliacoes(); })
      .catch(err => { aviso(err.erro, 'erro'); $btn.prop('disabled', false); });
  });

  // ------------------------------------------------------------------ Kits
  // O desconto é aplicado no carrinho pelo servidor quando todos os itens do kit estão lá.
  let kitsDoProduto = [];
  function montarKits(kits) {
    kitsDoProduto = kits;
    if (!kits.length) return;
    $('#kits-produto').html(kits.map(k => `
      <div class="col-lg-6">
        <article class="rs-kit h-100">
          <h3 class="h5 mb-1">${esc(k.nome)}</h3>
          <div class="rs-kit-itens">${k.itens.map(i => `<a href="produto.html?slug=${encodeURIComponent(i.slug)}" title="${esc(i.nome)}"><img src="${esc(i.imagem)}" alt="${esc(i.nome)}" width="64" height="64" loading="lazy"></a>`).join('<span class="mais" aria-hidden="true">+</span>')}</div>
          <ul class="small text-secondary ps-3 mb-2">${k.itens.map(i => `<li>${i.quantidadeKit > 1 ? `${i.quantidadeKit}x ` : ''}${esc(i.nome)}</li>`).join('')}</ul>
          <p class="mb-2"><span class="rs-preco-de">separados <s>${moeda(k.valor)}</s></span><br><strong class="fs-4">${moeda(k.preco)}</strong> <span class="rs-economia">Economize ${moeda(k.economia)}</span></p>
          <button type="button" class="btn btn-rs-sec w-100" data-adicionar-kit="${k.id}"><i class="bi bi-box2-heart me-2" aria-hidden="true"></i>Adicionar o kit</button>
        </article>
      </div>`).join(''));
    $('#secao-kits').prop('hidden', false);
  }
  $('#kits-produto').on('click', '[data-adicionar-kit]', function () {
    const kit = kitsDoProduto.find(k => k.id === Number($(this).data('adicionarKit')));
    // Item com tamanho: só o produto desta página, com o tamanho escolhido.
    if (kit.itens.some(i => i.temTamanhos && i.id !== produto.id)) { aviso('Escolha o tamanho de cada camiseta na página dela.', 'info'); return; }
    if (kit.itens.some(i => i.id === produto.id && i.temTamanhos) && !exigirTamanho()) return;
    const outros = kit.itens.filter(i => i.id !== produto.id);
    outros.forEach(i => carrinho.adicionar(i, i.quantidadeKit, null, { semPainel: true }));
    const principal = kit.itens.find(i => i.id === produto.id);
    carrinho.adicionar(produto, principal.quantidadeKit, tamanhoEscolhido(), { origem: document.querySelector('#imagem-principal'), gatilho: this });
  });

  // ------------------------------------------------------------------ Compre junto
  // O total dos selecionados é calculado pelo servidor (POST /api/carrinho/calcular).
  let complementos = [];
  function montarCompreJunto(lista) {
    if (!lista.length || produto.estoque <= 0) return;
    complementos = lista;
    registrarProdutos(lista);
    const item = (p, principal) => `
      <div class="rs-cj-item">
        <a href="produto.html?slug=${encodeURIComponent(p.slug)}" ${principal ? 'tabindex="-1" aria-hidden="true"' : ''}><img src="${esc(p.imagem)}" alt="" width="170" height="170" loading="lazy"></a>
        <div class="form-check">
          <input class="form-check-input" type="checkbox" id="cj-${p.id}" value="${p.id}" checked ${principal ? 'disabled' : ''}>
          <label class="form-check-label" for="cj-${p.id}">${principal ? '<strong>Este produto:</strong> ' : ''}${esc(p.nome)}<br><strong>${moeda(p.precoFinal)}</strong></label>
        </div>
      </div>`;
    $('#cj-itens').html([item(produto, true), ...lista.map(p => item(p, false))].join('<span class="rs-cj-mais" aria-hidden="true">+</span>'));
    $('#secao-compre-junto').prop('hidden', false);
    totalCompreJunto();
  }
  const selecionados = () => [produto, ...complementos.filter(p => $(`#cj-${p.id}`).is(':checked'))];
  function totalCompreJunto() {
    const lista = selecionados();
    $('#cj-qtd').text(`${lista.length} ${lista.length === 1 ? 'produto' : 'produtos'}`);
    $('#cj-total').addClass('opacity-50');
    api('POST', '/api/carrinho/calcular', { itens: lista.map(p => ({ id: p.id, quantidade: 1, tamanho: p.temTamanhos ? (tamanhoEscolhido() || p.variacoes.find(v => v.estoque > 0)?.tamanho) : null })) })
      .then(c => { $('#cj-total').text(moeda(c.subtotal)); $('#cj-pix').html(`ou <strong class="text-success">${moeda(c.pix.total)}</strong> no Pix`); })
      .catch(() => {})
      .finally(() => $('#cj-total').removeClass('opacity-50'));
  }
  $('#cj-itens').on('change', 'input', totalCompreJunto);
  $('#cj-adicionar').on('click', function () {
    if (!exigirTamanho()) return;
    const lista = selecionados();
    // Adiciona os complementos sem abrir o mini-carrinho e, por último, o produto da página (que abre o painel).
    lista.slice(1).forEach(p => carrinho.adicionar(p, 1, null, { semPainel: true }));
    carrinho.adicionar(produto, 1, tamanhoEscolhido(), { origem: document.querySelector('#imagem-principal'), gatilho: this });
  });

  // ------------------------------------------------------------------ Relacionados e vistos recentemente
  function montarRelacionados(lista) {
    if (!lista.length) return;
    registrarProdutos(lista);
    $('#relacionados').html(lista.map(p => `<div class="col">${cardProduto(p)}</div>`).join(''));
    $('#secao-relacionados').prop('hidden', false);
  }

  // Lista guardada só no navegador (os 12 últimos produtos abertos, o mais recente primeiro).
  function lerVistos() { try { return (JSON.parse(localStorage.getItem(CHAVE_VISTOS)) || []).map(Number); } catch (e) { return []; } }
  function registrarVisto(id) {
    try { localStorage.setItem(CHAVE_VISTOS, JSON.stringify([id, ...lerVistos().filter(x => x !== id)].slice(0, 12))); } catch (e) { /* ignora */ }
  }
  function montarVistos(atual) {
    const ids = lerVistos().filter(id => id !== atual).slice(0, 4);
    if (!ids.length) return;
    api('GET', '/api/produtos', { ids: ids.join(','), limite: 4 }).then(r => {
      const porId = new Map(r.produtos.map(p => [p.id, p]));
      const lista = ids.map(id => porId.get(id)).filter(Boolean);
      if (!lista.length) return;
      registrarProdutos(lista);
      $('#vistos').html(lista.map(p => `<div class="col">${cardProduto(p)}</div>`).join(''));
      $('#secao-vistos').prop('hidden', false);
    }).catch(() => {});
  }

  // ------------------------------------------------------------------ Barra de compra fixa (celular)
  // Aparece quando o botão principal sai da tela; o botão leva à escolha de tamanho quando falta.
  function prepararBarraCompra(p) {
    if (p.estoque <= 0 || !('IntersectionObserver' in window)) return;
    $('#barra-compra-img').attr('src', p.imagem);
    $('#barra-compra-nome').text(p.nome);
    $('#barra-compra-preco').text(moeda(p.precoFinal));
    const observador = new IntersectionObserver(([entrada]) => {
      const mostrar = !entrada.isIntersecting && entrada.boundingClientRect.top < 0;
      $('#barra-compra').prop('hidden', !mostrar);
      $('body').toggleClass('com-barra-compra', mostrar);
    });
    observador.observe(document.querySelector('#form-compra'));
  }
  $('#barra-compra-btn').on('click', () => {
    if (!exigirTamanho()) return;
    $('#form-compra').trigger('submit');
  });

  carregar();
});
