/* Controlador da página checkout.html.
 * Formulário de compra dividido em identificação, endereço, pagamento e revisão.
 * As validações orientam o usuário antes de enviar o pedido; o servidor valida tudo de novo
 * e calcula os valores. O pagamento é simulado, e o rascunho não guarda dados do cartão nem o CPF.
 */
// Finalização do pedido em etapas: identificação, endereço, pagamento e revisão.
$(function () {
  const { carrinho, moeda, esc, api, aviso, mostrarErros, limparErros, regex, exigirLogin, cupom, calcularCarrinho, sincronizarCarrinho } = RS;
  const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR',
    'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
  const NOMES_PAGAMENTO = { pix: 'Pix', cartao: 'Cartão de crédito', boleto: 'Boleto bancário' };
  const CAMPOS_ENDERECO = ['cep', 'endereco', 'numero', 'complemento', 'bairro', 'cidade', 'uf'];
  const RASCUNHO = 'riff_checkout';

  let etapa = 1;
  const pedido = {};
  let calculo = null;
  let numeroCalculo = 0;
  let enderecos = [];

  $('#uf').append(UFS.map(uf => `<option value="${uf}">${uf}</option>`).join(''));

  // Só clientes logados finalizam pedidos
  exigirLogin().then(usuario => {
    if (!carrinho.itens().length) {
      $('#checkout-vazio').prop('hidden', false);
      $('#etapas').hide();
      return;
    }
    // recupera o que já foi digitado nesta sessão do navegador
    let salvo = {};
    try { salvo = JSON.parse(sessionStorage.getItem(RASCUNHO)) || {}; } catch (e) { /* ignora */ }
    const inicial = { nome: usuario.nome, email: usuario.email, telefone: usuario.telefone || '', cpf: usuario.cpf || '', ...salvo };
    // O rascunho aparece por último para preservar dados já digitados ao voltar para esta tela.
    Object.entries(inicial).forEach(([campo, valor]) => {
      const $c = $(`.rs-etapa [name="${campo}"]`);
      if ($c.is(':radio')) $c.filter(`[value="${valor}"]`).prop('checked', true);
      else if ($c.is(':checkbox')) $c.prop('checked', !!valor);
      else if (!/^cartao/.test(campo)) $c.val(valor);
    });
    $('#checkout').prop('hidden', false);
    carregarEnderecos(!salvo.cep);
    resumo();
    alternarCartao();
  });

  // ------------------------------------------------------------------ Endereços salvos
  // Lista os endereços da conta como opções; "Outro endereço" mostra o formulário completo.
  // usarPadrao: sem rascunho, o endereço padrão já vem selecionado.
  function carregarEnderecos(usarPadrao) {
    api('GET', '/api/enderecos').then(lista => {
      enderecos = lista;
      if (!lista.length) return;
      $('#lista-enderecos').html(lista.map(e => `
        <input type="radio" class="btn-check" name="enderecoSalvo" id="end-${e.id}" value="${e.id}">
        <label for="end-${e.id}">
          <strong>${esc(e.apelido || 'Endereço')}</strong>${e.padrao ? ' <span class="badge text-bg-dark ms-1">Padrão</span>' : ''}<br>
          <span class="small text-secondary">${esc(e.endereco)}, ${esc(e.numero)}${e.complemento ? ` – ${esc(e.complemento)}` : ''} · ${esc(e.bairro)} · ${esc(e.cidade)}/${esc(e.uf)} · CEP ${esc(e.cep)}</span>
        </label>`).join('') + `
        <input type="radio" class="btn-check" name="enderecoSalvo" id="end-novo" value="novo">
        <label for="end-novo"><i class="bi bi-plus-circle me-1"></i><strong>Outro endereço</strong></label>`);
      $('#enderecos-salvos').prop('hidden', false);
      const padrao = lista.find(e => e.padrao) || lista[0];
      $(usarPadrao ? `#end-${padrao.id}` : '#end-novo').prop('checked', true);
      escolherEndereco();
    }).catch(() => { /* sem endereços salvos: segue com o formulário */ });
  }

  // Endereço salvo preenche os campos (que ficam ocultos); "novo" mostra o formulário e a opção de salvar.
  function escolherEndereco() {
    const valor = $('input[name="enderecoSalvo"]:checked').val();
    const salvo = enderecos.find(e => String(e.id) === valor);
    if (salvo) CAMPOS_ENDERECO.forEach(c => $(`#${c}`).val(salvo[c] || ''));
    $('#campos-endereco, #dica-cep').prop('hidden', !!salvo);
    $('#salvar-endereco').prop('checked', !salvo);
    resumo();
  }
  $('#lista-enderecos').on('change', 'input', escolherEndereco);

  // ------------------------------------------------------------------ Resumo lateral
  // Escolhas atuais que mudam os valores: UF da entrega, forma de pagamento e parcelas.
  function escolhas() {
    return {
      uf: $('#uf').val() || pedido.uf || '',
      cep: $('#cep').val() || pedido.cep || '',
      pagamento: $('input[name="pagamento"]:checked').val() || pedido.pagamento,
      parcelas: Number($('#parcelas').val()) || Number(pedido.parcelas) || 1,
      usarCashback: $('#usar-cashback').is(':checked'),
      email: pedido.email || $('#email').val()
    };
  }

  // Pede o cálculo ao servidor e mostra o resultado; nenhuma conta de dinheiro é feita aqui.
  // Respostas atrasadas (de mudanças rápidas) são ignoradas.
  function resumo() {
    const numero = ++numeroCalculo;
    $('#total').addClass('opacity-50');
    return calcularCarrinho(escolhas()).then(c => {
      if (numero !== numeroCalculo) return calculo;
      calculo = c;
      const avisos = sincronizarCarrinho(c);
      $('#resumo-avisos').html(avisos.map(esc).join('<br>'));
      if (!c.itens.length) { location.href = 'carrinho.html'; return c; }

      $('#resumo-itens').html(c.itens.map(i => `
        <li class="d-flex gap-3 align-items-center mb-3">
          <div class="rs-item-thumb position-relative" style="width:58px;height:58px"><img src="${esc(i.imagem)}" alt="" width="58" height="58"></div>
          <div class="flex-grow-1 small"><div class="fw-semibold lh-sm">${esc(i.nome)}</div><span class="text-secondary">${i.quantidade}x ${moeda(i.preco)}${i.tamanho ? ` · ${esc(i.tamanho)}` : ''}</span></div>
          <strong class="small">${moeda(i.total)}</strong>
        </li>`).join(''));
      $('#subtotal').text(moeda(c.subtotal));
      $('#linhas-promocoes').html(RS.linhasPromocoes(c));
      $('#linha-desconto').prop('hidden', !c.cupom || !c.descontoCupom);
      if (c.cupom) { $('#desconto-cupom').text(c.cupom.codigo); $('#desconto').text(`- ${moeda(c.descontoCupom)}`); }
      if (c.cupomErro && cupom.atual()) {
        cupom.remover();
        aviso(`${c.cupomErro} O cupom foi removido.`, 'erro', { duracao: 7000 });
      }
      if (c.frete) {
        $('#frete').html(c.frete.valor ? moeda(c.frete.valor) : '<span class="text-success">Grátis</span>');
        $('#frete-destino').text(`(${c.frete.uf})`);
        $('#resumo-prazo').html(`<i class="bi bi-truck me-1"></i>Entrega em ${c.frete.prazo.min} a ${c.frete.prazo.max} dias úteis (entre ${RS.data(c.frete.previsao.de).slice(0, 5)} e ${RS.data(c.frete.previsao.ate).slice(0, 5)}).`);
      } else {
        $('#frete').html('<span class="small text-secondary">Calculado na etapa de entrega</span>');
        $('#frete-destino').text('');
        $('#resumo-prazo').text('');
      }
      $('#linha-pix').prop('hidden', !c.descontoPagamento);
      $('#pix-percentual').text(c.pix.percentual);
      $('#desconto-pix').text(`- ${moeda(c.descontoPagamento)}`);
      $('#linha-juros').prop('hidden', !c.juros);
      $('#juros').text(moeda(c.juros));
      // Cashback: a opção de usar o saldo só aparece para quem tem saldo; os valores vêm do servidor.
      const cb = c.cashback;
      $('#bloco-cashback').prop('hidden', !(cb.saldo > 0));
      $('#cashback-saldo-texto').text(cb.maximo < cb.saldo
        ? `Saldo de ${moeda(cb.saldo)}. Neste pedido dá para usar ${moeda(cb.maximo)} (até ${cb.limiteUso}% dos produtos).`
        : `Saldo de ${moeda(cb.saldo)}, abatido do valor dos produtos.`);
      $('#linha-cashback').prop('hidden', !cb.usado);
      $('#cashback-usado').text(`- ${moeda(cb.usado)}`);
      $('#cashback-ganho').prop('hidden', !(cb.ganho > 0))
        .html(`<i class="bi bi-cash-coin" aria-hidden="true"></i> Você ganha <strong>${moeda(cb.ganho)}</strong> de cashback nesta compra.`);
      $('#total').text(moeda(c.total));

      // Rótulos das formas de pagamento e opções de parcelas, conforme as regras do servidor.
      $('#pix-rotulo').text(`${c.pix.percentual}% de desconto nos produtos · ${moeda(c.pix.total)}`);
      const sem = c.parcelas.filter(p => !p.juros).pop();
      $('#cartao-rotulo').text(sem && sem.n > 1 ? `Em até ${sem.n}x sem juros` : 'À vista no cartão');
      const atual = Number($('#parcelas').val()) || Number(pedido.parcelas) || 1;
      const escolhida = c.parcelas.some(p => p.n === atual) ? atual : 1;
      $('#parcelas').html(c.parcelas.map(p => `<option value="${p.n}"${p.n === escolhida ? ' selected' : ''}>${p.n}x de ${moeda(p.valor)} ${p.juros ? `com juros (total ${moeda(p.total)})` : 'sem juros'}</option>`).join(''));
      return c;
    }).catch(err => { aviso(err.erro, 'erro'); return calculo; })
      .finally(() => { if (numero === numeroCalculo) $('#total').removeClass('opacity-50'); });
  }

  // ------------------------------------------------------------------ Navegação entre etapas
  // Mostra uma etapa por vez e atualiza o foco e aria-current para orientar a navegação.
  function irPara(n) {
    // A etapa controla os formulários visíveis e o indicador de progresso; os dados anteriores continuam preenchidos.
    etapa = n;
    $('.rs-etapa').prop('hidden', true);
    $(`.rs-etapa[data-etapa="${n}"]`).prop('hidden', false);
    $('#etapas li').each(function (i) {
      $(this).toggleClass('feita', i + 1 < n).toggleClass('atual', i + 1 === n);
      if (i + 1 === n) $(this).attr('aria-current', 'step'); else $(this).removeAttr('aria-current');
    });
    if (n === 4) revisao(); else resumo();
    $('html, body').animate({ scrollTop: $('#etapas').offset().top - 110 }, 250);
    $(`.rs-etapa[data-etapa="${n}"]`).find('input, select, button').filter(':visible').first().trigger('focus');
  }

  $('[data-voltar]').on('click', () => irPara(etapa - 1));
  $('[data-ir]').on('click', function () { irPara(Number($(this).data('ir'))); });

  function lerCampos($form) {
    const dados = {};
    $form.serializeArray().forEach(({ name, value }) => { dados[name] = value.trim(); });
    // Caixas desmarcadas não entram em serializeArray; o valor falso precisa ficar registrado.
    $form.find('input:checkbox').each(function () { dados[this.name] = this.checked; });
    return dados;
  }

  // sessionStorage guarda o progresso durante a sessão; cartão e CPF ficam de fora.
  function salvarRascunho() {
    const { cartaoNumero, cartaoNome, cartaoValidade, cartaoCvv, cpf, ...seguro } = pedido;
    sessionStorage.setItem(RASCUNHO, JSON.stringify(seguro));
  }

  // ------------------------------------------------------------------ Validação de cada etapa
  const validacoes = {
    1(d) {
      const e = {};
      if (d.nome.length < 3 || !d.nome.includes(' ')) e.nome = 'Informe nome e sobrenome.';
      if (!regex.email.test(d.email)) e.email = 'Informe um e-mail válido.';
      if (!regex.telefone.test(d.telefone)) e.telefone = 'Informe um telefone com DDD, ex.: (34) 99999-9999.';
      if (!RS.cpfValido(d.cpf)) e.cpf = 'CPF inválido. Confira os números.';
      return e;
    },
    2(d) {
      const e = {};
      if (!regex.cep.test(d.cep)) e.cep = 'CEP inválido.';
      if (d.endereco.length < 3) e.endereco = 'Informe o endereço.';
      if (!d.numero) e.numero = 'Informe o número.';
      if (d.bairro.length < 2) e.bairro = 'Informe o bairro.';
      if (d.cidade.length < 2) e.cidade = 'Informe a cidade.';
      if (!UFS.includes(d.uf)) e.uf = 'Selecione o estado.';
      // Endereço salvo com dado incompleto: mostra o formulário para corrigir.
      if (Object.keys(e).length) { $('#end-novo').prop('checked', true); $('#campos-endereco, #dica-cep').prop('hidden', false); }
      return e;
    },
    3(d) {
      const e = {};
      if (d.pagamento !== 'cartao') return e;
      const numero = d.cartaoNumero.replace(/\D/g, '');
      if (!/^\d{13,19}$/.test(numero) || !luhn(numero)) e.cartaoNumero = 'Número de cartão inválido.';
      else if (!bandeiraDe(numero)) e.cartaoNumero = 'Bandeira não aceita.';
      if (d.cartaoNome.length < 3) e.cartaoNome = 'Informe o nome como está no cartão.';
      const [mm, aa] = d.cartaoValidade.split('/').map(Number);
      const venc = new Date(2000 + aa, mm, 0, 23, 59);
      if (!/^\d{2}\/\d{2}$/.test(d.cartaoValidade) || mm < 1 || mm > 12 || venc < new Date()) e.cartaoValidade = 'Validade inválida ou vencida.';
      if (!/^\d{3,4}$/.test(d.cartaoCvv)) e.cartaoCvv = 'CVV inválido.';
      return e;
    }
  };

  // Algoritmo de Luhn: confere o dígito verificador do cartão (o servidor confere de novo).
  function luhn(num) {
    let soma = 0;
    for (let i = 0; i < num.length; i++) {
      let d = Number(num[num.length - 1 - i]);
      if (i % 2) { d *= 2; if (d > 9) d -= 9; }
      soma += d;
    }
    return soma % 10 === 0;
  }

  // Bandeira pelos primeiros dígitos (mesmas faixas usadas em src/utils/pagamentos.js)
  function bandeiraDe(n) {
    if (/^(4011|4312|4389|4514|4576|5041|5066|5067|509|6277|6362|6363|650|6516|6550)/.test(n)) return ['elo', 'Elo'];
    if (/^(606282|3841)/.test(n)) return ['hipercard', 'Hipercard'];
    if (/^3[47]/.test(n)) return ['amex', 'American Express'];
    if (/^3(0[0-5]|[68])/.test(n)) return ['diners', 'Diners Club'];
    if (/^4/.test(n)) return ['visa', 'Visa'];
    if (/^(5[1-5]|2(2[2-9]|[3-6]|7[01]|720))/.test(n)) return ['mastercard', 'Mastercard'];
    return null;
  }

  $('form.rs-etapa').on('submit', function (e) {
    e.preventDefault();
    const $f = $(this);
    const n = Number($f.data('etapa'));
    const dados = lerCampos($f);
    limparErros($f);
    const erros = validacoes[n](dados);
    if (Object.keys(erros).length) { mostrarErros($f, erros); return; }
    Object.assign(pedido, dados);
    salvarRascunho();
    irPara(n + 1);
  });

  // ------------------------------------------------------------------ CEP (ViaCEP) e cartão
  $('#cep').on('input', function () {
    const cep = this.value.replace(/\D/g, '');
    if (cep.length !== 8) { $('#cep-status').text(''); return; }
    $('#cep-status').html('<span class="spinner-border spinner-border-sm me-1"></span> Buscando endereço...');
    $.getJSON(`https://viacep.com.br/ws/${cep}/json/`)
      .done(r => {
        if (r.erro) { $('#cep-status').text('CEP não encontrado. Preencha o endereço manualmente.'); return; }
        $('#endereco').val(r.logradouro || $('#endereco').val());
        $('#bairro').val(r.bairro || $('#bairro').val());
        $('#cidade').val(r.localidade);
        $('#uf').val(r.uf);
        $('#cep-status').html('<i class="bi bi-check-circle text-success"></i> Endereço encontrado.');
        $(r.logradouro ? '#numero' : '#endereco').trigger('focus');
        resumo();
      })
      .fail(() => $('#cep-status').text('Não foi possível consultar o CEP. Preencha manualmente.'));
  });

  function alternarCartao() {
    const cartao = $('input[name="pagamento"]:checked').val() === 'cartao';
    $('#dados-cartao').prop('hidden', !cartao).find('input').prop('required', cartao);
  }
  $('input[name="pagamento"]').on('change', () => { alternarCartao(); resumo(); });
  $('#usar-cashback').on('change', resumo);
  $('#parcelas').on('change', () => resumo());
  $('#uf').on('change', () => resumo());
  // Formata o número e mostra a bandeira do cartão
  $('#cartao-numero').on('input', function () {
    const d = this.value.replace(/\D/g, '').slice(0, 19);
    this.value = d.replace(/(\d{4})(?=\d)/g, '$1 ');
    const bandeira = bandeiraDe(d);
    $('#bandeira-cartao').prop('hidden', !bandeira).attr(bandeira ? { src: `img/pagamentos/${bandeira[0]}.svg`, alt: bandeira[1] } : {});
  });
  $('#cartao-validade').on('input', function () {
    const d = this.value.replace(/\D/g, '').slice(0, 4);
    this.value = d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
  });
  $('#cartao-cvv').on('input', function () { this.value = this.value.replace(/\D/g, '').slice(0, 4); });
  $('#cartao-nome').on('input', function () { this.value = this.value.toUpperCase(); });

  // ------------------------------------------------------------------ Revisão e confirmação
  // A revisão usa o cálculo atual do servidor (itens, descontos, parcelas e total).
  function revisao() {
    resumo().then(c => {
      if (!c) return;
      $('#revisao-itens').html(c.itens.map(i => `
        <li class="d-flex align-items-center gap-3 py-2 border-bottom">
          <div class="rs-item-thumb" style="width:52px;height:52px"><img src="${esc(i.imagem)}" alt="" width="58" height="58"></div>
          <span class="flex-grow-1">${esc(i.nome)}${i.tamanho ? ` <span class="badge text-bg-dark">${esc(i.tamanho)}</span>` : ''}<br><small class="text-secondary">${i.quantidade} x ${moeda(i.preco)}</small></span>
          <strong>${moeda(i.total)}</strong>
        </li>`).join(''));
      $('#revisao-endereco').html(`${esc(pedido.nome)} · CPF ${esc(pedido.cpf)}<br>${esc(pedido.endereco)}, ${esc(pedido.numero)}${pedido.complemento ? ' – ' + esc(pedido.complemento) : ''}<br>
        ${esc(pedido.bairro)} – ${esc(pedido.cidade)}/${esc(pedido.uf)}<br>CEP ${esc(pedido.cep)}`);
      let pag = NOMES_PAGAMENTO[pedido.pagamento];
      if (pedido.pagamento === 'pix') pag += `<br>${c.pix.percentual}% de desconto nos produtos: ${moeda(c.total)}<br><span class="text-secondary">O código Pix vale por 30 minutos.</span>`;
      if (pedido.pagamento === 'boleto') pag += '<br><span class="text-secondary">Vence em 3 dias úteis.</span>';
      if (pedido.pagamento === 'cartao') {
        const p = c.parcelas.find(o => o.n === c.parcelasEscolhidas) || c.parcelas[0];
        const b = bandeiraDe(pedido.cartaoNumero.replace(/\D/g, ''));
        pag += `<br>${b ? esc(b[1]) : 'Cartão'} final ${esc(pedido.cartaoNumero.replace(/\D/g, '').slice(-4))} · ${p.n}x de ${moeda(p.valor)} ${p.juros ? 'com juros' : 'sem juros'}`;
      }
      $('#revisao-pagamento').html(pag);
    });
  }

  // Erro de campo devolvido pelo servidor: volta para a etapa do campo e destaca o problema.
  function mostrarErrosDoServidor(campos) {
    const nome = Object.keys(campos)[0];
    const $form = $(`form.rs-etapa:has([name="${nome}"])`);
    if (!$form.length) return false;
    if (CAMPOS_ENDERECO.includes(nome)) { $('#end-novo').prop('checked', true); $('#campos-endereco, #dica-cep').prop('hidden', false); }
    irPara(Number($form.data('etapa')));
    mostrarErros($form, campos);
    return true;
  }

  $('#confirmar').on('click', function () {
    const $btn = $(this).prop('disabled', true).html('<span class="spinner-border spinner-border-sm me-2"></span>Registrando pedido...');
    const cartao = pedido.pagamento === 'cartao';
    const corpo = {
      nome: pedido.nome, email: pedido.email, telefone: pedido.telefone, cpf: pedido.cpf,
      cep: pedido.cep, endereco: pedido.endereco, numero: pedido.numero, complemento: pedido.complemento,
      bairro: pedido.bairro, cidade: pedido.cidade, uf: pedido.uf, pagamento: pedido.pagamento,
      // Endereço salvo escolhido desmarca a opção (escolherEndereco); só um endereço novo é gravado.
      salvarEndereco: !!pedido.salvarEndereco,
      enderecoPadrao: !!pedido.enderecoPadrao,
      cupom: cupom.atual(),
      usarCashback: $('#usar-cashback').is(':checked'),
      parcelas: cartao ? Number($('#parcelas').val()) || 1 : 1,
      // Só número e validade vão ao servidor, para conferência; o CVV fica no navegador.
      cartaoNumero: cartao ? pedido.cartaoNumero.replace(/\D/g, '') : undefined,
      cartaoValidade: cartao ? pedido.cartaoValidade : undefined,
      itens: carrinho.itens().map(i => ({ id: i.id, quantidade: i.quantidade, tamanho: i.tamanho }))
    };
    api('POST', '/api/pedidos', corpo)
      .then(r => {
        carrinho.limpar();
        cupom.remover();
        sessionStorage.removeItem(RASCUNHO);
        location.href = `pedido-confirmado.html?id=${encodeURIComponent(r.pedido.id)}`;
      })
      .catch(err => {
        $btn.prop('disabled', false).html('<i class="bi bi-lock-fill me-2"></i>Confirmar pedido');
        if (err.status === 401) { location.href = `login.html?voltar=${encodeURIComponent('checkout.html')}`; return; }
        aviso(err.erro, 'erro', { duracao: 7000 });
        // Cupom recusado, estoque ou parcelas mudaram: o resumo é recalculado para o cliente conferir.
        if (err.campos && err.campos.cupom) cupom.remover();
        if (err.campos && Object.keys(err.campos).length && mostrarErrosDoServidor(err.campos)) return;
        if (err.status === 400 || err.status === 409) revisao();
      });
  });
});
