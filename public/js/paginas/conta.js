/* Controlador da página conta.html.
 * Área do cliente: pedidos (linha do tempo datada, rastreio e "comprar novamente"), dados pessoais,
 * endereços salvos, favoritos e troca de senha. Cada aba pode ser aberta pelo # da URL
 * (#pedidos, #dados, #enderecos, #favoritos, #seguranca). Os dados vêm sempre do usuário da sessão.
 */
$(function () {
  const { api, esc, moeda, dataHora, exigirLogin, aviso, mostrarErros, limparErros, regex, carrinho, estoqueDe } = RS;
  const NOME_STATUS = { recebido: 'Recebido', em_separacao: 'Em separação', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado' };
  const SITUACOES = { pendente: 'Aguardando pagamento', aprovado: 'Pago', expirado: 'Pagamento vencido', cancelado: 'Pagamento cancelado', estornado: 'Pagamento estornado' };
  // Mesma regra do servidor: depois de enviado, o pedido não pode mais ser cancelado.
  const CANCELAVEIS = ['recebido', 'em_separacao'];
  const PAGAMENTOS = { pix: 'Pix', cartao: 'Cartão de crédito', boleto: 'Boleto' };
  const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR',
    'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
  let pedidos = [];
  let enderecos = [];

  // Abre a aba indicada no endereço (ex.: conta.html#enderecos) e mantém o # ao trocar de aba.
  function abrirAbaDoEndereco() {
    const aba = location.hash.slice(1);
    if (['pedidos', 'dados', 'enderecos', 'favoritos', 'cashback', 'mensagens', 'seguranca'].includes(aba)) bootstrap.Tab.getOrCreateInstance(`#aba-${aba}`).show();
  }
  $('.rs-conta-menu [data-bs-toggle="tab"]').on('shown.bs.tab', function () { history.replaceState(null, '', `#${this.id.replace('aba-', '')}`); });
  window.addEventListener('hashchange', abrirAbaDoEndereco);
  abrirAbaDoEndereco();

  $('#end-uf').append(UFS.map(uf => `<option value="${uf}">${uf}</option>`).join(''));

  exigirLogin().then(u => {
    $('#saudacao').text(`Olá, ${u.nome.split(' ')[0]}!`);
    $('#conta-nome').val(u.nome);
    $('#conta-email').val(u.email);
    $('#conta-telefone').val(u.telefone || '');
    $('#conta-cpf').val(u.cpf || '');
    $('#link-admin').prop('hidden', u.perfil !== 'admin');
    carregarPedidos();
    carregarEnderecos();
    carregarFavoritos();
    carregarCashback();
    carregarMensagens();
  });

  // ------------------------------------------------------------------ Mensagens (Fale conosco)
  // O servidor busca pelo e-mail da sessão; a aba mostra cada mensagem com a resposta da loja, se houver.
  const ASSUNTOS = { duvida: 'Dúvida sobre produto', pedido: 'Meu pedido', troca: 'Troca ou devolução', sugestao: 'Sugestão', outro: 'Outro assunto' };
  function carregarMensagens() {
    api('GET', '/api/mensagens/minhas').then(lista => {
      const respondidas = lista.filter(m => m.resposta).length;
      $('#badge-respostas').text(respondidas).prop('hidden', !respondidas)
        .attr('aria-label', `${respondidas} ${respondidas === 1 ? 'resposta' : 'respostas'}`);
      $('#conta-mensagens').html(lista.length
        ? lista.map(m => `
          <article class="rs-mensagem-cliente">
            <div class="d-flex justify-content-between flex-wrap gap-2 mb-2">
              <span class="badge text-bg-light border">${ASSUNTOS[m.assunto] || esc(m.assunto)}</span>
              <small class="text-secondary">${dataHora(m.criado_em)}</small>
            </div>
            <p class="mb-3" style="white-space:pre-line">${esc(m.mensagem)}</p>
            ${m.resposta
              ? `<div class="rs-resposta">
                  <small class="d-block text-secondary mb-1"><i class="bi bi-reply me-1" aria-hidden="true"></i>Resposta da Riff Store · ${dataHora(m.respondida_em)}</small>
                  <p class="mb-0" style="white-space:pre-line">${esc(m.resposta)}</p>
                </div>`
              : '<small class="text-secondary"><i class="bi bi-hourglass-split me-1" aria-hidden="true"></i>Aguardando resposta (até 2 dias úteis).</small>'}
          </article>`).join('')
        : '<p class="text-secondary">Você ainda não enviou mensagens. Dúvidas sobre produtos, pedidos ou trocas? <a href="contato.html">Fale conosco</a>.</p>');
    }).catch(err => $('#conta-mensagens').html(`<div class="alert alert-danger">${esc(err.erro)}</div>`));
  }

  // ------------------------------------------------------------------ Cashback
  // Saldo e extrato calculados pelo servidor; aqui só a apresentação.
  const TIPOS_CASHBACK = {
    credito: 'Cashback da compra', uso: 'Saldo usado na compra',
    devolucao: 'Saldo devolvido (pedido cancelado)', estorno: 'Cashback retirado (pedido cancelado)'
  };
  function carregarCashback() {
    api('GET', '/api/cashback').then(c => {
      $('#cashback-saldo').text(moeda(c.saldo));
      $('#cashback-regra').html(c.percentual > 0
        ? `Você recebe <strong>${String(c.percentual).replace('.', ',')}%</strong> do valor pago em produtos, assim que o pagamento é aprovado. O saldo pode pagar até ${c.limiteUso}% dos produtos de um pedido: é só marcar a opção na etapa de pagamento.`
        : 'O cashback está desativado no momento. O saldo que você já tem continua valendo.');
      $('#cashback-extrato').html(c.movimentos.length
        ? `<ul class="rs-cashback-extrato">${c.movimentos.map(m => `
            <li>
              <div><strong>${TIPOS_CASHBACK[m.tipo] || esc(m.tipo)}</strong>
                <small>${dataHora(m.data)}${m.pedidoId ? ` · <a href="pedido-confirmado.html?id=${m.pedidoId}">Pedido #${String(m.pedidoId).padStart(4, '0')}</a>` : ''}</small></div>
              <span class="${m.valor < 0 ? 'saida' : 'entrada'}">${m.valor < 0 ? '-' : '+'} ${moeda(Math.abs(m.valor))}</span>
            </li>`).join('')}</ul>`
        : '<p class="text-secondary">Nenhum lançamento ainda. O cashback da sua próxima compra aparece aqui.</p>');
    }).catch(err => $('#cashback-extrato').html(`<div class="alert alert-danger">${esc(err.erro)}</div>`));
  }

  // ------------------------------------------------------------------ Pedidos
  // A API filtra o histórico pelo usuário da sessão, sem aceitar o ID de outra conta.
  function carregarPedidos() {
    api('GET', '/api/pedidos').then(lista => {
      pedidos = lista;
      const validos = lista.filter(p => p.status !== 'cancelado');
      const total = validos.reduce((s, p) => s + p.total, 0);
      $('#resumo-conta').text(lista.length
        ? `${validos.length} ${validos.length === 1 ? 'pedido realizado' : 'pedidos realizados'} · ${moeda(total)} em compras`
        : 'Você ainda não fez nenhum pedido.');
      if (!lista.length) {
        $('#lista-pedidos').html(`
          <div class="rs-vazio rs-painel">
            <i class="bi bi-box-seam" aria-hidden="true"></i>
            <h3 class="mt-3">Nenhum pedido ainda</h3>
            <p class="text-secondary">Quando você fizer um pedido, ele aparece aqui com cada etapa da entrega.</p>
            <a href="produtos.html" class="btn btn-rs">Ir às compras</a>
          </div>`);
        return;
      }
      $('#lista-pedidos').html(lista.map(p => `
        <article class="rs-pedido">
          <div class="rs-pedido-topo">
            <div><small>Pedido</small><strong>#${String(p.id).padStart(4, '0')}</strong></div>
            <div><small>Data</small><strong>${dataHora(p.criado_em)}</strong></div>
            <div><small>Total</small><strong>${moeda(p.total)}</strong></div>
            <div><small>Pagamento</small><strong>${PAGAMENTOS[p.forma_pagamento]}</strong></div>
            <span class="rs-status rs-status-${p.status} ms-md-auto">${NOME_STATUS[p.status]}</span>
          </div>
          <div class="p-3 p-md-4">
            <div class="row g-4">
              <div class="col-md-5">${RS.linhaDoTempoPedido(p)}</div>
              <div class="col-md-7">
                <ul class="list-unstyled mb-0">
                  ${p.itens.map(i => `
                    <li class="d-flex align-items-center gap-3 py-2">
                      <a class="rs-item-thumb" style="width:56px;height:56px" href="produto.html?slug=${encodeURIComponent(i.slug)}"><img src="${esc(i.imagem)}" alt="" width="56" height="56"></a>
                      <div class="flex-grow-1 small">
                        <a class="rs-item-nome" href="produto.html?slug=${encodeURIComponent(i.slug)}">${esc(i.nome_produto)}</a>
                        <div class="text-secondary">${i.quantidade} x ${moeda(i.preco_unitario)}${i.tamanho ? ` · Tamanho ${esc(i.tamanho)}` : ''}</div>
                      </div>
                      ${p.status === 'entregue' ? `<a href="produto.html?slug=${encodeURIComponent(i.slug)}#avaliacoes" class="btn btn-sm btn-rs-sec"><i class="bi bi-star me-1"></i>Avaliar</a>` : ''}
                    </li>`).join('')}
                </ul>
              </div>
            </div>
            <div class="small text-secondary border-top pt-3 mt-3">Entrega em ${esc(p.cidade)}/${esc(p.uf)} · Frete ${p.frete ? moeda(p.frete) : 'grátis'}${Number(p.desconto_promocoes) > 0 ? ` · Promoções (${esc(p.promocoes || '')}): -${moeda(p.desconto_promocoes)}` : ''}${Number(p.desconto) > 0 ? ` · Cupom ${esc(p.cupom)}: -${moeda(p.desconto)}` : ''}${Number(p.desconto_pagamento) > 0 ? ` · Desconto Pix: -${moeda(p.desconto_pagamento)}` : ''}${p.parcelas > 1 ? ` · ${p.parcelas}x no cartão${Number(p.juros) > 0 ? ` (juros de ${moeda(p.juros)})` : ''}` : ''}${p.prazo_max ? ` · Prazo: ${p.prazo_min} a ${p.prazo_max} dias úteis` : ''}</div>
            <div class="d-flex flex-wrap align-items-center gap-2 mt-3">
              <span class="rs-situacao rs-situacao-${esc(p.situacao_pagamento)}">${SITUACOES[p.situacao_pagamento] || ''}</span>
              <a class="btn btn-sm btn-rs-sec" href="pedido-confirmado.html?id=${p.id}">${p.situacao_pagamento === 'pendente' ? 'Ver como pagar' : 'Ver detalhes'}</a>
              <button type="button" class="btn btn-sm btn-rs" data-comprar-novamente="${p.id}"><i class="bi bi-arrow-repeat me-1" aria-hidden="true"></i>Comprar novamente</button>
              ${CANCELAVEIS.includes(p.status) ? `<button type="button" class="btn btn-sm btn-link text-danger ms-sm-auto" data-cancelar-pedido="${p.id}">Cancelar pedido</button>` : ''}
            </div>
          </div>
        </article>`).join(''));
    }).catch(err => $('#lista-pedidos').html(`<div class="alert alert-danger">${esc(err.erro)}</div>`));
  }

  // Cancelar: o servidor confere de novo se o pedido é desta conta e se ainda não foi enviado.
  $('#lista-pedidos').on('click', '[data-cancelar-pedido]', async function () {
    const pedido = pedidos.find(p => p.id === Number($(this).data('cancelarPedido')));
    const numero = `#${String(pedido.id).padStart(4, '0')}`;
    const consequencia = pedido.situacao_pagamento === 'aprovado'
      ? 'O valor pago será estornado (simulação).'
      : 'Nenhum valor foi cobrado.';
    if (!(await RS.confirmar({ titulo: `Cancelar o pedido ${numero}?`, mensagem: `${consequencia} Os itens voltam ao estoque e o cancelamento não pode ser desfeito.`, botao: 'Cancelar pedido' }))) return;
    $(this).prop('disabled', true);
    api('POST', `/api/pedidos/${pedido.id}/cancelar`)
      .then(r => { aviso(r.mensagem, 'sucesso'); carregarPedidos(); carregarCashback(); })
      .catch(err => { aviso(err.erro, 'erro'); carregarPedidos(); });
  });

  // Comprar novamente: coloca no carrinho os itens do pedido que ainda estão disponíveis,
  // com o preço e o estoque de agora (o carrinho limita a quantidade ao estoque do tamanho).
  $('#lista-pedidos').on('click', '[data-comprar-novamente]', function () {
    const pedido = pedidos.find(p => p.id === Number($(this).data('comprarNovamente')));
    const $btn = $(this).prop('disabled', true);
    const ids = [...new Set(pedido.itens.map(i => i.produto_id))];
    api('GET', '/api/produtos', { ids: ids.join(','), limite: 48 }).then(r => {
      const porId = new Map(r.produtos.map(p => [p.id, p]));
      const indisponiveis = [];
      const adicionar = [];
      pedido.itens.forEach(i => {
        const p = porId.get(i.produto_id);
        const livre = p ? estoqueDe(p, i.tamanho) : 0;
        if (!p || livre <= 0) indisponiveis.push(i.nome_produto + (i.tamanho ? ` (${i.tamanho})` : ''));
        else adicionar.push({ p, tamanho: i.tamanho, quantidade: Math.min(i.quantidade, livre) });
      });
      adicionar.forEach((a, n) => carrinho.adicionar(a.p, a.quantidade, a.tamanho, n === adicionar.length - 1 ? { gatilho: this } : { semPainel: true }));
      if (indisponiveis.length) aviso(`Indisponíveis no momento: ${indisponiveis.join(', ')}.`, adicionar.length ? 'info' : 'erro', { duracao: 8000 });
    }).catch(err => aviso(err.erro, 'erro')).finally(() => $btn.prop('disabled', false));
  });

  // ------------------------------------------------------------------ Meus dados
  $('#form-dados').on('submit', function (e) {
    // PUT atualiza os dados da conta autenticada; o usuário não escolhe o ID de outra conta neste formulário.
    e.preventDefault();
    const $f = $(this);
    limparErros($f);
    const dados = { nome: $('#conta-nome').val().trim(), telefone: $('#conta-telefone').val().trim(), cpf: $('#conta-cpf').val().trim() };
    const erros = {};
    if (dados.nome.length < 3) erros.nome = 'Informe seu nome completo.';
    if (dados.telefone && !regex.telefone.test(dados.telefone)) erros.telefone = 'Informe um telefone com DDD.';
    if (dados.cpf && !RS.cpfValido(dados.cpf)) erros.cpf = 'CPF inválido. Confira os números.';
    if (Object.keys(erros).length) return mostrarErros($f, erros);
    api('PUT', '/api/auth/conta', dados)
      .then(r => { aviso(r.mensagem, 'sucesso'); $('#saudacao').text(`Olá, ${r.usuario.nome.split(' ')[0]}!`); })
      .catch(err => (Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')));
  });

  // ------------------------------------------------------------------ Senha
  // Exclusão da conta: senha + confirmação. O servidor recusa se houver pedido em andamento.
  $('#form-excluir-conta').on('submit', async function (e) {
    e.preventDefault();
    const $f = $(this);
    limparErros($f);
    const senha = $('#excluir-senha').val();
    if (!senha) return mostrarErros($f, { senha: 'Digite sua senha.' });
    if (!(await RS.confirmar({ titulo: 'Excluir sua conta?', mensagem: 'Seus dados pessoais, endereços, favoritos, avaliações e o saldo de cashback serão apagados. Não dá para desfazer.', botao: 'Excluir conta' }))) return;
    const $btn = $f.find('[type=submit]').prop('disabled', true);
    api('DELETE', '/api/auth/conta', { senha })
      .then(r => {
        carrinho.limpar && carrinho.limpar();
        aviso(r.mensagem, 'sucesso');
        setTimeout(() => { location.href = 'index.html'; }, 1500);
      })
      .catch(err => { (err.campos && Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')); $btn.prop('disabled', false); });
  });

  $('#form-senha').on('submit', function (e) {
    e.preventDefault();
    const $f = $(this);
    limparErros($f);
    const dados = { senhaAtual: $('#senha-atual').val(), novaSenha: $('#nova-senha').val() };
    const erros = {};
    if (!dados.senhaAtual) erros.senhaAtual = 'Informe a senha atual.';
    if (dados.novaSenha.length < 6) erros.novaSenha = 'A nova senha deve ter pelo menos 6 caracteres.';
    if ($('#nova-senha2').val() !== dados.novaSenha) erros.novaSenha2 = 'As senhas não conferem.';
    if (Object.keys(erros).length) return mostrarErros($f, erros);
    api('PUT', '/api/auth/senha', dados)
      .then(r => { aviso(r.mensagem, 'sucesso'); $f[0].reset(); })
      .catch(err => (Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')));
  });

  // ------------------------------------------------------------------ Endereços
  const modalEndereco = new bootstrap.Modal('#modal-endereco');
  let enderecoEditando = null;
  function carregarEnderecos() {
    api('GET', '/api/enderecos').then(lista => {
      enderecos = lista;
      $('#lista-enderecos').html(lista.map(e => `
        <div class="col-md-6">
          <article class="rs-painel rs-endereco-card">
            <div class="d-flex justify-content-between align-items-start gap-2">
              <h3 class="h6 mb-1">${esc(e.apelido || 'Endereço')}${e.padrao ? ' <span class="badge text-bg-dark ms-1">Padrão</span>' : ''}</h3>
            </div>
            <p class="small mb-3">${e.destinatario ? `${esc(e.destinatario)}<br>` : ''}${esc(e.endereco)}, ${esc(e.numero)}${e.complemento ? ` – ${esc(e.complemento)}` : ''}<br>${esc(e.bairro)} – ${esc(e.cidade)}/${esc(e.uf)}<br>CEP ${esc(e.cep)}</p>
            <div class="d-flex flex-wrap gap-2">
              <button type="button" class="btn btn-sm btn-rs-sec" data-editar-endereco="${e.id}">Editar</button>
              ${e.padrao ? '' : `<button type="button" class="btn btn-sm btn-rs-sec" data-padrao-endereco="${e.id}">Tornar padrão</button>`}
              <button type="button" class="btn btn-sm btn-light text-danger" data-excluir-endereco="${e.id}" aria-label="Excluir ${esc(e.apelido || 'endereço')}"><i class="bi bi-trash3"></i></button>
            </div>
          </article>
        </div>`).join('') || '<div class="col-12"><div class="rs-vazio rs-painel"><i class="bi bi-geo-alt" aria-hidden="true"></i><p class="text-secondary mt-2">Nenhum endereço salvo. Os endereços também podem ser salvos no checkout.</p></div></div>');
    }).catch(err => $('#lista-enderecos').html(`<div class="col-12 alert alert-danger">${esc(err.erro)}</div>`));
  }
  function abrirEndereco(e) {
    enderecoEditando = e ? e.id : null;
    const $f = $('#form-endereco');
    $f[0].reset();
    limparErros($f);
    $('#end-cep-status').text('');
    $('#titulo-modal-endereco').text(e ? 'Editar endereço' : 'Novo endereço');
    if (e) {
      ['apelido', 'destinatario', 'cep', 'endereco', 'numero', 'complemento', 'bairro', 'cidade', 'uf'].forEach(c => $(`#end-${c}`).val(e[c] || ''));
      $('#end-padrao').prop('checked', e.padrao);
    }
    modalEndereco.show();
  }
  $('#novo-endereco').on('click', () => abrirEndereco(null));
  $('#lista-enderecos')
    .on('click', '[data-editar-endereco]', function () { abrirEndereco(enderecos.find(e => e.id === $(this).data('editarEndereco'))); })
    .on('click', '[data-padrao-endereco]', function () {
      api('PATCH', `/api/enderecos/${$(this).data('padraoEndereco')}/padrao`).then(r => { aviso(r.mensagem, 'sucesso'); carregarEnderecos(); }).catch(err => aviso(err.erro, 'erro'));
    })
    .on('click', '[data-excluir-endereco]', async function () {
      if (!(await RS.confirmar({ titulo: 'Excluir endereço?', mensagem: 'O endereço sai da sua conta. Pedidos já feitos não mudam.', botao: 'Excluir' }))) return;
      api('DELETE', `/api/enderecos/${$(this).data('excluirEndereco')}`).then(r => { aviso(r.mensagem, 'sucesso'); carregarEnderecos(); }).catch(err => aviso(err.erro, 'erro'));
    });

  // ViaCEP preenche o endereço a partir do CEP (o servidor valida de novo ao salvar).
  $('#end-cep').on('input', function () {
    const cep = this.value.replace(/\D/g, '');
    if (cep.length !== 8) { $('#end-cep-status').text(''); return; }
    $('#end-cep-status').text('Buscando endereço...');
    $.getJSON(`https://viacep.com.br/ws/${cep}/json/`)
      .done(r => {
        if (r.erro) { $('#end-cep-status').text('CEP não encontrado. Preencha manualmente.'); return; }
        $('#end-endereco').val(r.logradouro || $('#end-endereco').val());
        $('#end-bairro').val(r.bairro || $('#end-bairro').val());
        $('#end-cidade').val(r.localidade);
        $('#end-uf').val(r.uf);
        $('#end-cep-status').text('Endereço encontrado.');
        $(r.logradouro ? '#end-numero' : '#end-endereco').trigger('focus');
      })
      .fail(() => $('#end-cep-status').text('Não foi possível consultar o CEP. Preencha manualmente.'));
  });

  $('#form-endereco').on('submit', function (e) {
    e.preventDefault();
    const $f = $(this);
    limparErros($f);
    const d = {};
    ['apelido', 'destinatario', 'cep', 'endereco', 'numero', 'complemento', 'bairro', 'cidade', 'uf'].forEach(c => { d[c] = $(`#end-${c}`).val().trim(); });
    d.padrao = $('#end-padrao').is(':checked');
    const erros = {};
    if (!regex.cep.test(d.cep)) erros.cep = 'CEP inválido.';
    if (d.endereco.length < 3) erros.endereco = 'Informe o endereço.';
    if (!d.numero) erros.numero = 'Informe o número.';
    if (d.bairro.length < 2) erros.bairro = 'Informe o bairro.';
    if (d.cidade.length < 2) erros.cidade = 'Informe a cidade.';
    if (!UFS.includes(d.uf)) erros.uf = 'Selecione o estado.';
    if (Object.keys(erros).length) return mostrarErros($f, erros);
    const req = enderecoEditando ? api('PUT', `/api/enderecos/${enderecoEditando}`, d) : api('POST', '/api/enderecos', d);
    req.then(r => { aviso(r.mensagem, 'sucesso'); modalEndereco.hide(); carregarEnderecos(); })
      .catch(err => (Object.keys(err.campos).length ? mostrarErros($f, err.campos) : aviso(err.erro, 'erro')));
  });

  // ------------------------------------------------------------------ Favoritos
  function carregarFavoritos() {
    const ids = RS.favoritos.ids();
    if (!ids.length) {
      $('#conta-favoritos').html('<div class="col-12"><div class="rs-vazio rs-painel"><i class="bi bi-heart" aria-hidden="true"></i><p class="text-secondary mt-2">Toque no coração dos produtos para guardá-los aqui.</p><a href="produtos.html" class="btn btn-rs">Ver produtos</a></div></div>');
      return;
    }
    $('#conta-favoritos').html(RS.esqueletosCards(Math.min(ids.length, 6)));
    api('GET', '/api/produtos', { ids: ids.join(','), limite: 48 }).then(r => {
      const porId = new Map(r.produtos.map(p => [p.id, p]));
      const lista = ids.map(id => porId.get(id)).filter(Boolean);
      RS.registrarProdutos(lista);
      $('#conta-favoritos').html(lista.map(p => `<div class="col">${RS.cardProduto(p)}</div>`).join(''));
    }).catch(() => {});
  }
  // Ao desmarcar um coração (aqui ou em outra aba), a lista é refeita.
  $(document).on('favoritos:alterado', carregarFavoritos);
});
