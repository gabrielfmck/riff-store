/*
 * A página inicial solicita banners, categorias, mais vendidos, ofertas, kits, lançamentos,
 * "compre o visual" e depoimentos pela API. Todos os números exibidos vêm do banco: descontos,
 * contagens regressivas, vendas e avaliações (nenhuma prova social é inventada).
 * O carrossel e a faixa de bandas podem ser pausados; com "reduzir movimento", não andam sozinhos.
 */
// Controlador da página inicial.
$(function () {
  const { api, esc, moeda, cardProduto, registrarProdutos, montarContagem, estrelas } = RS;
  const reduzirMovimento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Foto de cada categoria (com a foto de um produto como reserva)
  const fotosCategoria = {
    camisetas: ['camisetas-arara', 'img/fotos/produtos/camiseta-acdc-highway-to-hell.jpg', 'Do grunge ao metal'],
    vinil: ['loja-discos-2', 'img/fotos/produtos/vinil-pink-floyd-dark-side.jpg', '180 gramas'],
    cds: ['cds-caixa', 'img/fotos/produtos/cd-guns-n-roses-use-your-illusion-i.jpg', 'Remasterizados'],
    posteres: ['posteres-parede', 'img/fotos/produtos/poster-led-zeppelin-physical-graffiti.jpg', 'Para a sua parede'],
    acessorios: ['palhetas-guitarra', 'img/fotos/produtos/kit-palhetas-riff.jpg', 'Palhetas, bonés e mais']
  };

  // map transforma a lista em cards; join une os fragmentos antes de inseri-los no DOM.
  function grade($alvo, produtos, opcoes) {
    // Registrar a lista antes de montar os cards mantém os botões de compra rápida ligados aos produtos.
    registrarProdutos(produtos);
    $alvo.html(produtos.map(p => `<div class="col">${cardProduto(p, opcoes)}</div>`).join(''));
  }

  function esqueletos($alvo, n) {
    // Os blocos reservam espaço enquanto a API responde, reduzindo saltos no layout dos produtos.
    $alvo.html(RS.esqueletosCards(n));
  }

  // ------------------------------------------------------------------ Carrossel de banners
  // Banners cadastrados no painel (com período de exibição e, se for o caso, ligados a uma campanha).
  // **trecho** do título vira destaque; {maior_desconto} vira o maior desconto real das ofertas.
  const ofertasPromessa = api('GET', '/api/produtos/ofertas').catch(() => []);
  const tituloBanner = (b, desconto) => esc(b.titulo.replace('{maior_desconto}', desconto ? `${desconto}%` : ''))
    .replace(/\*\*(.+?)\*\*/g, '<span>$1</span>');

  Promise.all([api('GET', '/api/banners').catch(() => null), ofertasPromessa]).then(([banners, ofertas]) => {
    if (!banners || !banners.length) return;
    const maior = ofertas.reduce((m, p) => (p.descontoPercentual > (m ? m.descontoPercentual : 0) ? p : m), null);
    // Banner de oferta sem nenhuma oferta valendo não aparece (o título ficaria sem o número).
    const lista = banners.filter(b => b.decoracao !== 'oferta' || maior);
    if (!lista.length) return;

    $('#rs-carrossel-slides').html(lista.map((b, i) => {
      const titulo = tituloBanner(b, maior && maior.descontoPercentual);
      const tag = i === 0 ? 'h1' : 'h2';
      const botoes = [
        b.cta_texto ? `<a href="${esc(b.cta_link)}" class="btn btn-rs btn-lg">${esc(b.cta_texto)} <i class="bi bi-arrow-right ms-1" aria-hidden="true"></i></a>` : '',
        b.cta2_texto ? `<a href="${esc(b.cta2_link)}" class="btn btn-outline-light btn-rs-claro btn-lg">${esc(b.cta2_texto)}</a>` : ''
      ].join('');
      let lateral = '';
      if (b.decoracao === 'disco') {
        lateral = '<div class="col-lg-6 d-none d-lg-block"><div class="rs-vinil-giro" aria-hidden="true"><img class="disco" src="img/fotos/disco-banner.webp" alt="" width="820" height="820"></div></div>';
      } else if (b.decoracao === 'oferta' && maior) {
        const img = maior.galeria.find(g => g.includes('/capas/')) || maior.imagem;
        lateral = `<div class="col-lg-6 d-none d-lg-block"><a class="rs-hero-oferta-produto" href="produto.html?slug=${encodeURIComponent(maior.slug)}"><img src="${esc(img)}" class="rs-oferta-hero-img" alt="Em oferta: ${esc(maior.nome)}" width="460" height="460"></a></div>`;
      } else if (b.imagem_lateral) {
        // Imagem escolhida no painel: ilustra o texto ao lado, por isso fica fora da leitura de tela.
        lateral = `<div class="col-lg-6 d-none d-lg-block"><img src="${esc(b.imagem_lateral)}" class="rs-hero-lateral-img rs-anima" alt="" width="760" height="760"></div>`;
      }
      const contagem = (b.decoracao === 'oferta' && maior) || (b.decoracao === 'campanha' && b.campanha_fim)
        ? `<p class="small text-white-50 mb-1 rs-anima">${b.decoracao === 'campanha' ? 'Termina em:' : 'A próxima oferta termina em:'}</p><div class="rs-anima mb-4" data-contagem-banner="${esc(b.decoracao === 'campanha' ? b.campanha_fim : ofertas[0].promocaoFim)}"></div>`
        : '';
      return `
        <div class="carousel-item${i === 0 ? ' active' : ''}">
          <div class="rs-slide${b.decoracao === 'disco' ? ' rs-slide-vinil' : b.decoracao === 'oferta' ? ' rs-slide-oferta' : ''}">
            <div class="rs-slide-bg com-foto" data-fundo="${esc(b.imagem)}" role="img" aria-label="${esc(b.imagem_alt || '')}"></div>
            <div class="container">
              <div class="row align-items-center g-4 g-lg-5">
                <div class="${lateral ? 'col-lg-6' : 'col-lg-8 col-xl-7'}">
                  ${b.kicker ? `<span class="rs-kicker claro rs-anima">${esc(b.kicker)}</span>` : ''}
                  <${tag} class="rs-hero-titulo rs-anima">${titulo}</${tag}>
                  ${b.subtitulo ? `<p class="lead rs-anima">${esc(b.subtitulo)}</p>` : ''}
                  ${contagem}
                  ${botoes ? `<div class="d-flex flex-wrap gap-2 mt-4 rs-anima">${botoes}</div>` : ''}
                </div>
                ${lateral}
              </div>
            </div>
          </div>
        </div>`;
    }).join(''));
    // Fundo com endereço absoluto: dentro de uma variável CSS, um caminho relativo seria lido a partir de css/.
    $('#rs-carrossel-slides [data-fundo]').each(function () { this.style.setProperty('--foto', `url("${new URL($(this).data('fundo'), location.href).href}")`); });
    $('#rs-carrossel-slides [data-contagem-banner]').each(function () { montarContagem($(this), $(this).data('contagemBanner')); });
    $('#rs-carrossel-indicadores').html(lista.length > 1 ? lista.map((b, i) => `<button type="button" data-bs-target="#rs-carrossel" data-bs-slide-to="${i}"${i === 0 ? ' class="active" aria-current="true"' : ''} aria-label="Banner ${i + 1}: ${esc(b.kicker || b.titulo.replace(/\*\*/g, ''))}"></button>`).join('') : '');
    $('#rs-carrossel .carousel-control-prev, #rs-carrossel .carousel-control-next').prop('hidden', lista.length < 2);
    iniciarCarrossel(lista.length);
    ajustarHero(true);
  });

  // Troca automática a cada 7 segundos, com botão de pausa; parada com "reduzir movimento".
  function iniciarCarrossel(total) {
    const el = document.querySelector('#rs-carrossel');
    const carrossel = bootstrap.Carousel.getOrCreateInstance(el, { interval: 7000, ride: false, pause: 'hover', touch: true });
    if (total < 2) return;
    let pausado = reduzirMovimento;
    const $btn = $('#rs-carrossel-pausa').prop('hidden', false);
    const atualizar = () => {
      $btn.attr({ 'aria-pressed': pausado, 'aria-label': pausado ? 'Retomar troca automática dos banners' : 'Pausar troca automática dos banners' })
        .find('i').attr('class', `bi ${pausado ? 'bi-play-fill' : 'bi-pause-fill'}`);
      if (pausado) carrossel.pause(); else carrossel.cycle();
    };
    $btn.on('click', () => { pausado = !pausado; atualizar(); });
    atualizar();
  }

  // ------------------------------------------------------------------ Benefícios
  // Os números vêm das regras de preço do painel (frete grátis, Pix e parcelas).
  RS.configuracoes().then(c => {
    if (!c) return;
    if (c.instagram) $('#link-instagram').attr('href', c.instagram);
    if (c.frete_gratis_minimo) $('#beneficio-frete').text(`acima de ${moeda(Number(c.frete_gratis_minimo)).replace(',00', '')}`);
    if (c.parcelas_sem_juros) $('#beneficio-parcelas').text(`Até ${c.parcelas_sem_juros}x sem juros`);
    if (c.desconto_pix) $('#beneficio-pix').text(`ou ${String(c.desconto_pix).replace('.', ',')}% off no Pix`);
  });

  // ------------------------------------------------------------------ Categorias em mosaico
  api('GET', '/api/categorias').then(cats => {
    // O mosaico tem 5 posições (a primeira, grande); as demais categorias seguem no menu e nos filtros.
    $('#rs-categorias').html(cats.slice(0, 5).map(c => {
      // Categoria nova cadastrada no painel: usa a foto escolhida lá (ou a imagem neutra).
      const [foto, reserva, frase] = fotosCategoria[c.slug] || ['', c.imagem || 'img/site/sem-imagem.svg', ''];
      return `
        <a class="rs-cat" href="produtos.html?categoria=${esc(c.slug)}">
          <span class="rs-cat-bg" data-bg-foto="${foto}" style="background-image:url('${reserva}')"></span>
          <div class="rs-cat-info">
            <span class="rs-cat-rotulo"><span class="rs-cat-frase">${esc(frase)} · </span>${c.total} produtos</span>
            <h3>${esc(c.nome)}</h3>
            <span class="rs-cat-cta">Ver categoria <i class="bi bi-arrow-right" aria-hidden="true"></i></span>
          </div>
        </a>`;
    }).join(''));
    RS.aplicarFotos('#rs-categorias');
  });

  // ------------------------------------------------------------------ Altura do banner
  // A primeira tela (sem rolar) termina exatamente no fim da faixa vermelha das bandas.
  let larguraAnterior = 0;
  let alturaAnterior = 0;
  let quadroHero;
  function ajustarHero(forcar) {
    const hero = document.querySelector('.rs-hero');
    const faixa = document.querySelector('.rs-marquee');
    if (!hero || !faixa) return;
    const viewport = window.visualViewport;
    const alturaTela = viewport?.height || window.innerHeight;
    const mudouLargura = window.innerWidth !== larguraAnterior;
    // Zoom e teclado não devem encolher o banner enquanto o visitante interage com a página.
    if (viewport && viewport.scale > 1.05) return;
    const campoAtivo = document.activeElement;
    if (campoAtivo?.matches('input, textarea, [contenteditable="true"]') && campoAtivo.getClientRects().length) return;
    // Atualiza com a barra do navegador no topo; durante a rolagem, preserva a posição do conteúdo.
    if (!forcar && !mudouLargura && (Math.abs(alturaTela - alturaAnterior) < 1 || window.scrollY > 1)) return;
    larguraAnterior = window.innerWidth;
    alturaAnterior = alturaTela;
    const topo = hero.getBoundingClientRect().top + window.scrollY;
    const alturaFaixa = faixa.getBoundingClientRect().height;
    const margemFaixa = parseFloat(window.getComputedStyle(faixa).marginTop) || 0;
    // A margem negativa sobrepõe a faixa; arredondar para cima evita expor o fundo branco abaixo dela.
    const alturaMinima = window.innerWidth < 768 ? 0 : 420;
    const ateAFaixa = Math.ceil(alturaTela - topo - alturaFaixa - margemFaixa);
    const altura = window.innerWidth < 768
      ? Math.min(ateAFaixa, Math.max(420, Math.round(alturaTela * 0.7)))
      : Math.max(alturaMinima, ateAFaixa);
    hero.style.setProperty('--rs-hero-altura', `${altura}px`);
  }
  function agendarHero(forcar = false) {
    cancelAnimationFrame(quadroHero);
    quadroHero = requestAnimationFrame(() => ajustarHero(forcar));
  }
  ajustarHero(true);
  $(window).on('load', () => agendarHero(true)).on('resize', () => agendarHero());
  // A faixa de campanha entra depois do carregamento e empurra o banner para baixo.
  $(document).on('layout:alterado', () => agendarHero(true));
  window.visualViewport?.addEventListener('resize', () => agendarHero());
  window.addEventListener('scroll', () => { if (window.scrollY <= 1) agendarHero(); }, { passive: true });
  if (document.fonts) document.fonts.ready.then(() => ajustarHero(true));

  // ------------------------------------------------------------------ Faixa de bandas
  // Conteúdo duplicado para o laço contínuo. Bandas com logo incluído em img/bandas/ aparecem com o logo.
  const LOGOS_BANDAS = ['ac-dc', 'bring-me-the-horizon', 'ghost', 'guns-n-roses', 'iron-maiden', 'kiss', 'led-zeppelin', 'legiao-urbana',
    'metallica', 'nirvana', 'queen', 'ramones', 'rolling-stones', 'sepultura', 'slipknot'];
  // Bandas que ficam fora da faixa (continuam no catálogo e no menu de bandas).
  const FORA_DA_FAIXA = ['pink-floyd', 'secos-molhados'];
  const slugBanda = nome => nome.normalize('NFD').replace(/[̀-ͯ']/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  api('GET', '/api/bandas').then(bandas => {
    const bandasDaFaixa = bandas.filter(b => !FORA_DA_FAIXA.includes(slugBanda(b.nome)));
    const itens = bandasDaFaixa.map(b => {
      const slug = slugBanda(b.nome);
      const marca = LOGOS_BANDAS.includes(slug)
        ? `<img class="rs-marquee-logo rs-logo-${slug}" src="img/bandas/${slug}.png" alt="${esc(b.nome)}">`
        : esc(b.nome);
      return `<a href="produtos.html?bandas=${encodeURIComponent(b.nome)}" title="${esc(b.nome)}">${marca}<img src="img/site/mao-chifrada.svg" alt=""></a>`;
    }).join('');
    $('#rs-marquee').html(itens + itens.replace(/<a /g, '<a tabindex="-1" aria-hidden="true" '));
    ajustarHero(true);
    $('#rs-marquee img').one('load', () => ajustarHero(true));
  });
  // Pausa da faixa (também para ao passar o mouse ou focar um link dela, pelo CSS).
  $('#rs-marquee-pausa').on('click', function () {
    const pausado = !$('.rs-marquee').hasClass('pausado');
    $('.rs-marquee').toggleClass('pausado', pausado);
    $(this).attr({ 'aria-pressed': pausado, 'aria-label': pausado ? 'Retomar a faixa de bandas' : 'Pausar a faixa de bandas' })
      .find('i').attr('class', `bi ${pausado ? 'bi-play-fill' : 'bi-pause-fill'}`);
  });

  // ------------------------------------------------------------------ Mais vendidos (itens_pedido)
  esqueletos($('#rs-destaques'), 4);
  api('GET', '/api/produtos/mais-vendidos').then(lista => {
    if (lista.length >= 4) return grade($('#rs-destaques'), lista.slice(0, 8));
    // Loja com poucas vendas: completa com os destaques escolhidos no painel.
    return api('GET', '/api/produtos/destaques').then(destaques => {
      const ids = new Set(lista.map(p => p.id));
      grade($('#rs-destaques'), [...lista, ...destaques.filter(p => !ids.has(p.id))].slice(0, 8));
    });
  });

  // ------------------------------------------------------------------ Lançamentos
  esqueletos($('#rs-novos'), 4);
  api('GET', '/api/produtos', { ordem: 'novos', limite: 4 }).then(r => grade($('#rs-novos'), r.produtos));

  // ------------------------------------------------------------------ Vistos recentemente
  // A página do produto grava os ids abertos em localStorage (riff_vistos, o mais recente primeiro).
  // Aqui a lista é conferida na API (preço e estoque atuais) e mostrada na mesma ordem.
  const CHAVE_VISTOS = 'riff_vistos';
  function lerVistos() { try { return (JSON.parse(localStorage.getItem(CHAVE_VISTOS)) || []).map(Number).filter(Boolean); } catch (e) { return []; } }
  const vistos = lerVistos().slice(0, 4);
  if (vistos.length) {
    api('GET', '/api/produtos', { ids: vistos.join(','), limite: 4 }).then(r => {
      const porId = new Map(r.produtos.map(p => [p.id, p]));
      const lista = vistos.map(id => porId.get(id)).filter(Boolean); // produtos excluídos ou inativos saem da lista
      if (!lista.length) return;
      grade($('#rs-vistos'), lista);
      $('#secao-vistos').prop('hidden', false);
    }).catch(() => {});
  }
  $('#limpar-vistos').on('click', () => {
    try { localStorage.removeItem(CHAVE_VISTOS); } catch (e) { /* ignora */ }
    $('#secao-vistos').prop('hidden', true);
  });

  // ------------------------------------------------------------------ Ofertas com contagem regressiva
  esqueletos($('#rs-ofertas'), 4);
  ofertasPromessa.then(ofertas => {
    if (!ofertas.length) { $('#ofertas').hide(); return; }
    grade($('#rs-ofertas'), ofertas.slice(0, 4), { contagem: true });
    // a contagem grande acompanha a oferta que termina primeiro
    montarContagem($('#rs-contagem-ofertas'), ofertas[0].promocaoFim);
  });

  // ------------------------------------------------------------------ Kits e combos
  // Preço do kit, soma dos itens e economia vêm do servidor; o desconto é aplicado no carrinho.
  const kitsMostrados = new Map();
  function adicionarConjunto(kit, gatilho) {
    const semTamanho = kit.itens.filter(i => !i.temTamanhos);
    const comTamanho = kit.itens.filter(i => i.temTamanhos);
    semTamanho.slice(0, -1).forEach(i => RS.carrinho.adicionar(i, i.quantidadeKit, null, { semPainel: true }));
    if (comTamanho.length) {
      // Os acessórios já entram; a camiseta abre a visualização rápida para escolher o tamanho.
      if (semTamanho.length) RS.carrinho.adicionar(semTamanho[semTamanho.length - 1], semTamanho[semTamanho.length - 1].quantidadeKit, null, { semPainel: true });
      RS.aviso(`Escolha o tamanho de "${comTamanho[0].nome}" para completar o ${kit.nome}.`, 'info');
      RS.abrirVisualizacao(comTamanho[0], null, gatilho);
      return;
    }
    const ultimo = semTamanho[semTamanho.length - 1];
    RS.carrinho.adicionar(ultimo, ultimo.quantidadeKit, null, { gatilho });
  }
  const itensDoKit = k => k.itens.map(i => `<a href="produto.html?slug=${encodeURIComponent(i.slug)}" title="${esc(i.nome)}"><img src="${esc(i.imagem)}" alt="${esc(i.nome)}" width="72" height="72" loading="lazy"></a>`).join('<span class="mais" aria-hidden="true">+</span>');

  api('GET', '/api/kits', { tipo: 'kit' }).then(kits => {
    if (!kits.length) return;
    kits.forEach(k => kitsMostrados.set(k.id, k));
    registrarProdutos(kits.flatMap(k => k.itens));
    $('#rs-kits').html(kits.slice(0, 3).map(k => `
      <div class="col-md-6 col-lg-4">
        <article class="rs-kit rs-kit-home">
          <h3 class="h5 mb-1">${esc(k.nome)}</h3>
          <p class="small text-secondary mb-0">${esc(k.descricao || '')}</p>
          <div class="rs-kit-itens">${itensDoKit(k)}</div>
          <p class="mt-auto mb-2"><span class="rs-preco-de">separados <s>${moeda(k.valor)}</s></span><br><strong class="fs-4">${moeda(k.preco)}</strong> <span class="rs-economia">Economize ${moeda(k.economia)}</span></p>
          ${k.disponivel
            ? `<button type="button" class="btn btn-rs-escuro w-100" data-adicionar-conjunto="${k.id}"><i class="bi bi-box2-heart me-2" aria-hidden="true"></i>Adicionar o kit</button>`
            : '<p class="small text-secondary mb-0">Um dos itens está esgotado no momento.</p>'}
        </article>
      </div>`).join(''));
    $('#secao-kits').prop('hidden', false);
  }).catch(() => {});

  // ------------------------------------------------------------------ Compre o visual
  api('GET', '/api/kits', { tipo: 'visual' }).then(visuais => {
    const v = visuais[0];
    if (!v) return;
    kitsMostrados.set(v.id, v);
    registrarProdutos(v.itens);
    const foto = new URL(v.imagem, location.href).href;
    $('#rs-visual').html(`
      <div class="rs-visual">
        <div class="rs-visual-foto" data-fundo="${esc(foto)}" role="img" aria-label="${esc(v.nome)}: foto do visual"></div>
        <div class="rs-visual-texto">
          <span class="rs-kicker claro">Compre o visual</span>
          <h2 class="mt-2" id="titulo-visual">${esc(v.nome)}</h2>
          <p class="text-white-50">${esc(v.descricao || '')}</p>
          <ul class="rs-visual-itens">${v.itens.map(i => `
            <li><img src="${esc(i.imagem)}" alt="" width="56" height="56" loading="lazy">
              <span><a href="produto.html?slug=${encodeURIComponent(i.slug)}">${esc(i.nome)}</a><br><small class="text-white-50">${moeda(i.precoFinal)}${i.temTamanhos ? ' · escolha o tamanho' : ''}</small></span></li>`).join('')}
          </ul>
          <p class="mb-3"><span class="rs-preco-de">separados <s>${moeda(v.valor)}</s></span><br><strong class="fs-3">${moeda(v.preco)}</strong> <span class="rs-economia">Economize ${moeda(v.economia)}</span></p>
          ${v.disponivel ? `<button type="button" class="btn btn-rs btn-lg" data-adicionar-conjunto="${v.id}"><i class="bi bi-bag-plus me-2" aria-hidden="true"></i>Quero o visual completo</button>` : '<p class="small text-white-50">Um dos itens está esgotado no momento.</p>'}
          <p class="small text-white-50 mt-2 mb-0">O preço do visual vale com todos os itens no carrinho.</p>
        </div>
      </div>`);
    $('#rs-visual [data-fundo]').each(function () { this.style.backgroundImage = `url("${$(this).data('fundo')}")`; });
    $('#secao-visual').prop('hidden', false);
  }).catch(() => {});

  $(document).on('click', '[data-adicionar-conjunto]', function () {
    const kit = kitsMostrados.get(Number($(this).data('adicionarConjunto')));
    if (kit) adicionarConjunto(kit, this);
  });

  // ------------------------------------------------------------------ Depoimentos reais
  api('GET', '/api/avaliacoes/destaques').then(r => {
    if (!r.total) { $('#rs-depoimentos').closest('section').hide(); return; }
    $('#nota-loja').html(`<span class="valor">${r.media.toFixed(1).replace('.', ',')}</span>
      <div>${estrelas(r.media)}<br><small class="text-secondary">média de ${r.total} ${r.total === 1 ? 'avaliação' : 'avaliações'} de clientes</small></div>`);
    $('#rs-depoimentos').html(r.avaliacoes.slice(0, 3).map(a => `
      <div class="col-md-4">
        <article class="rs-depoimento">
          ${estrelas(a.nota)}
          <p>${esc(a.comentario)}</p>
          <div class="autor"><span class="rs-avatar">${esc(a.autor[0])}</span>
            <div><strong>${esc(a.autor)}</strong>${a.cidade ? `<small>${esc(a.cidade)}</small>` : ''}
              <a class="produto" href="produto.html?slug=${encodeURIComponent(a.slug)}">sobre ${esc(a.produto)}</a></div>
          </div>
        </article>
      </div>`).join(''));
  }).catch(() => $('#rs-depoimentos').closest('section').hide());

  // ------------------------------------------------------------------ Vídeos
  // Só carrega o player do YouTube quando o visitante clica
  $(document).on('click', '.rs-video[data-video]', function () {
    const id = $(this).data('video');
    const titulo = $(this).attr('aria-label');
    $(this).replaceWith(`<div class="rs-video"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0" title="${esc(titulo)}"
      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>`);
  });
});
