/* =========================================================================
   ÍCONES (LUCIDE)
   -------------------------------------------------------------------------
   Renderiza todo <i data-lucide="..."></i> da página como SVG de verdade.
   Roda assim que este arquivo executa (script no fim do <body>, então o
   HTML da página já existe nesse momento).

   Páginas que montam HTML novo depois disso via JavaScript (espacos.html,
   usuarios.html) precisam chamar renderizarIconesLucide() de novo depois
   de inserir esse HTML nas suas próprias funções de renderização.
   ========================================================================= */
function renderizarIconesLucide() {
  if (typeof lucide !== 'undefined') {
    lucide.createIcons({ attrs: { 'stroke-width': 1.75 } });
  }
}
renderizarIconesLucide();


/* =========================================================================
   PROTEÇÃO DE ROTAS
   -------------------------------------------------------------------------
   index.html, login.html e cadastro.html podem ser vistas sem sessão ativa.
   Qualquer outra página (dashboard, espaços, fila, impressoras, usuários,
   configurações) exige um usuário logado no Supabase — caso contrário,
   redireciona para login.html.

   Importante: isso é só uma conveniência de navegação no front-end. Quem
   realmente protege os dados é o RLS configurado nas tabelas do Supabase;
   mesmo sem essa checagem, ninguém sem sessão consegue ler/escrever dados
   sensíveis.
   ========================================================================= */
(function () {
  var PAGINAS_PUBLICAS = ['', 'index.html', 'login.html', 'cadastro.html'];
  var paginaAtual = window.location.pathname.split('/').pop();

  if (PAGINAS_PUBLICAS.indexOf(paginaAtual) === -1) {
    supabaseClient.auth.getSession().then(function (resultado) {
      if (!resultado.data.session) {
        window.location.href = 'login.html';
      }
    });
  }
})();


/* =========================================================================
   CONFIGURAÇÃO DO EMAILJS
   ========================================================================= */

if (typeof emailjs !== 'undefined') {
  emailjs.init({
    publicKey: "aiwzR_9fnFpSvjeee"
  });
}

const serviceID = "printflowkey";

const templateID = "PrintingError";

// E-MAIL DO USUÁRIO -> usado apenas pelo botão "Simular Alerta" do dashboard.
// TODO: quando o alerta de falha real for implementado, buscar o e-mail do
// usuário logado via supabaseClient.auth.getUser() em vez de usar um valor fixo.
const emailUsuario = "vinii.aguilherme@gmail.com";


/* =========================================================================
   TOASTS (notificações rápidas no canto da tela)
   -------------------------------------------------------------------------
   Função global para poder ser chamada tanto pelas interações internas
   deste arquivo quanto pela função simularAlerta() logo abaixo, que é
   acionada via onclick="" direto no HTML do botão "Simular Alerta".

   type: "success" (padrão, verde) ou "error" (vermelho) — troca apenas
   o ícone e a cor, mantendo o mesmo modelo visual do toast.
   ========================================================================= */
function showToast(title, message, type) {
  var toastStack = document.getElementById('toastStack');
  if (!toastStack) return;

  var isError = type === 'error';
  var iconMarkup = isError
    ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>'
    : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 11-5.93-9.14"/><path d="M22 4L12 14.01l-3-3"/></svg>';

  var toast = document.createElement('div');
  toast.className = 'toast';
  toast.innerHTML =
    '<span class="toast__icon' + (isError ? ' toast__icon--danger' : '') + '">' + iconMarkup + '</span>' +
    '<div>' +
    '<div class="toast__title">' + title + '</div>' +
    '<div class="toast__msg">' + message + '</div>' +
    '</div>' +
    '<button class="toast__close" type="button" aria-label="Fechar">' +
    '<i data-lucide="x"></i>' +
    '</button>';

  toastStack.appendChild(toast);
  renderizarIconesLucide();

  // Pequeno delay para permitir a transição de entrada
  requestAnimationFrame(function () {
    toast.classList.add('is-visible');
  });

  function removeToast() {
    toast.classList.remove('is-visible');
    setTimeout(function () { toast.remove(); }, 250);
  }

  toast.querySelector('.toast__close').addEventListener('click', removeToast);
  setTimeout(removeToast, 4500);
}


/* =========================================================================
   SIMULAR ALERTA — função do botão "Simular Alerta" (dashboard.html)
   -------------------------------------------------------------------------
   Envia um e-mail de teste via EmailJS, simulando o alerta que o sistema
   enviaria de verdade caso uma impressora falhasse durante uma impressão.
   ========================================================================= */
function simularAlerta() {
  emailjs.send(
    serviceID,
    templateID,
    {
      user: "Usuário Teste",
      email: emailUsuario,
      impressao: "Peça de Teste",
      impressora: "Ender 3",
      horario: new Date().toLocaleString()
    }
  )
    .then(function () {
      showToast('Alerta enviado', 'O e-mail de teste foi enviado com sucesso para ' + emailUsuario + '.');
    })
    .catch(function (erro) {
      console.error(erro);
      showToast('Falha no envio', 'Não foi possível enviar o e-mail de alerta agora. Tente novamente em instantes.', 'error');
    });
}


/* =========================================================================
   INICIAIS DO NOME (usado no avatar) — função global para poder ser
   chamada tanto pelo script.js quanto por scripts de página (perfil.html).
   -------------------------------------------------------------------------
   Várias palavras separadas por espaço: inicial de cada palavra
   (ex.: "Vinícius Guilherme" -> "VG", "João Pedro Silva" -> "JPS").

   Uma palavra só: apenas a inicial dela (ex.: "Maria" -> "M").
   ========================================================================= */
function calcularIniciais(nome) {
  var partes = (nome || '').trim().split(/\s+/).filter(Boolean);

  if (partes.length === 0) return '';

  if (partes.length === 1) {
    return partes[0][0].toUpperCase();
  }

  return partes.map(function (palavra) {
    return palavra[0].toUpperCase();
  }).join('');
}


/* =========================================================================
   CONFIRMAÇÃO (substitui o window.confirm do navegador)
   -------------------------------------------------------------------------
   Uso:  var ok = await confirmarAcao({
           titulo: 'Remover usuário',
           mensagem: 'Remover "Ana" deste espaço?',
           textoConfirmar: 'Remover',
           perigo: true          // botão vermelho (ações destrutivas)
         });
         if (!ok) return;
   Devolve uma Promise: true = Confirmar, false = Cancelar/X/clique fora/Esc.
   Usa textContent, então nomes digitados por usuários não injetam HTML.
   ========================================================================= */
function confirmarAcao(opcoes) {
  opcoes = opcoes || {};

  return new Promise(function (resolve) {
    var overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML =
      '<div class="modal" role="dialog" aria-modal="true">' +
        '<div class="modal__head"><h3 class="modal__title"></h3>' +
        '<button class="modal__close" type="button" aria-label="Fechar"><i data-lucide="x"></i></button></div>' +
        '<div class="modal__body"><p></p></div>' +
        '<div class="modal__actions">' +
          '<button type="button" class="btn btn-outline" data-cancelar>Cancelar</button>' +
          '<button type="button" class="btn ' + (opcoes.perigo ? 'btn-danger' : 'btn-primary') + '" data-confirmar></button>' +
        '</div>' +
      '</div>';

    overlay.querySelector('.modal__title').textContent = opcoes.titulo || 'Confirmar';
    overlay.querySelector('.modal__body p').textContent = opcoes.mensagem || '';
    var btnConfirmar = overlay.querySelector('[data-confirmar]');
    btnConfirmar.textContent = opcoes.textoConfirmar || 'Confirmar';

    document.body.appendChild(overlay);
    renderizarIconesLucide();
    requestAnimationFrame(function () { overlay.classList.add('is-open'); });
    btnConfirmar.focus();

    function fechar(resultado) {
      document.removeEventListener('keydown', aoTeclar);
      overlay.classList.remove('is-open');
      setTimeout(function () { overlay.remove(); }, 250);
      resolve(resultado);
    }
    function aoTeclar(e) { if (e.key === 'Escape') fechar(false); }

    btnConfirmar.addEventListener('click', function () { fechar(true); });
    overlay.querySelector('[data-cancelar]').addEventListener('click', function () { fechar(false); });
    overlay.querySelector('.modal__close').addEventListener('click', function () { fechar(false); });
    overlay.addEventListener('click', function (e) { if (e.target === overlay) fechar(false); });
    document.addEventListener('keydown', aoTeclar);
  });
}


/* =========================================================================
   PERMISSÕES POR CARGO
   -------------------------------------------------------------------------
   obterPermissoes() devolve (uma única vez por página, em cache) os dados
   do espaço atual (?espaco_id=) — incluindo { cargo, principal, nome } —
   via RPC detalhes_espaco(). Retorna null se não houver espaço na URL ou
   se o usuário não tiver acesso a ele.

   Cargos: 'Dono' (com 'principal' = true para o dono principal 👑),
   'Operador' e 'Maker'.

   Uso no HTML: qualquer elemento com data-requer-cargo="Dono,Operador"
   só aparece para quem tem um desses cargos (fica escondido para os demais).

   Importante: isso só esconde botões na tela. Quem realmente bloqueia as
   ações são as funções RPC e o RLS do Supabase.
   ========================================================================= */
var permissoesPromise = null;

function obterPermissoes() {
  if (permissoesPromise) return permissoesPromise;

  var espacoId = new URLSearchParams(window.location.search).get('espaco_id');

  if (!espacoId) {
    permissoesPromise = Promise.resolve(null);
    return permissoesPromise;
  }

  permissoesPromise = supabaseClient
    .rpc('detalhes_espaco', { p_espaco_id: espacoId })
    .then(function (resultado) {
      if (resultado.error || !resultado.data) {
        console.error('Erro ao buscar permissões do espaço:', resultado.error);
        return null;
      }
      return resultado.data;
    });

  return permissoesPromise;
}


document.addEventListener('DOMContentLoaded', function () {

  /* =======================================================================
     1. PILHA DE TOASTS
     A função showToast() foi movida para o escopo global (fora deste
     bloco), pois também precisa ser chamada por simularAlerta(), que é
     disparada via onclick="" diretamente no HTML.
     ======================================================================= */
  var toastStack = document.getElementById('toastStack');

  /* =======================================================================
     2. LOGIN — via Supabase Auth
     ======================================================================= */
  var loginForm = document.getElementById('loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async function (event) {
      event.preventDefault();

      const email = document.getElementById('loginEmail').value.trim();
      const senha = document.getElementById('loginSenha').value;

      if (!email || !senha) {
        showToast('Atenção', 'Preencha todos os campos.', 'error');
        return;
      }

      const { error } = await supabaseClient.auth.signInWithPassword({
        email: email,
        password: senha
      });

      if (error) {
        showToast('Erro no login', error.message, 'error');
        return;
      }

      window.location.href = 'espacos.html';
    });
  }

  /* =======================================================================
     3. CADASTRO — via Supabase Auth
     -------------------------------------------------------------------------
     nome vai no "data" do signUp; um gatilho no banco (handle_new_user)
     copia esse valor pra tabela public.usuarios assim que a conta é criada.
     Cargo não é coletado aqui — é atribuído ao usuário dentro de um
     espaço (quem ingressa entra como Maker).
     ======================================================================= */
  var cadastroForm = document.getElementById('cadastroForm');
  if (cadastroForm) {
    cadastroForm.addEventListener('submit', async function (event) {
      event.preventDefault();

      const nome = document.getElementById('cadastroNome').value.trim();
      const email = document.getElementById('cadastroEmail').value.trim();
      const senha = document.getElementById('cadastroSenha').value;
      const confirmarSenha = document.getElementById('cadastroConfirmarSenha').value;

      if (!nome || !email || !senha) {
        showToast('Atenção', 'Preencha todos os campos obrigatórios.', 'error');
        return;
      }

      if (senha !== confirmarSenha) {
        showToast('Erro', 'As senhas não coincidem!', 'error');
        return;
      }

      const { error } = await supabaseClient.auth.signUp({
        email: email,
        password: senha,
        options: {
          data: { nome: nome }
        }
      });

      if (error) {
        showToast('Erro no cadastro', error.message, 'error');
        return;
      }

      showToast('Sucesso', 'Cadastro realizado! Verifique seu e-mail para confirmar a conta antes de entrar.', 'success');
      setTimeout(function () {
        window.location.href = 'login.html';
      }, 1500);
    });
  }

  /* =======================================================================
     4. DROPDOWNS (avatar e notificações no topbar do dashboard)
     ======================================================================= */
  function setupDropdown(buttonId, menuId) {
    var button = document.getElementById(buttonId);
    var menu = document.getElementById(menuId);
    if (!button || !menu) return;

    button.addEventListener('click', function (event) {
      event.stopPropagation();
      var isOpen = menu.classList.contains('is-open');
      closeAllDropdowns();
      if (!isOpen) menu.classList.add('is-open');
    });
  }

  function closeAllDropdowns() {
    document.querySelectorAll('.dropdown__menu.is-open').forEach(function (menu) {
      menu.classList.remove('is-open');
    });
  }

  setupDropdown('avatarButton', 'avatarMenu');
  setupDropdown('notifButton', 'notifMenu');

  // Fecha os dropdowns ao clicar fora deles
  document.addEventListener('click', closeAllDropdowns);

  /* =======================================================================
     4.1. AVATAR — mostra as iniciais do usuário logado (sessão ativa)
     ======================================================================= */
  var avatarButton = document.getElementById('avatarButton');
  if (avatarButton) {
    supabaseClient.auth.getUser().then(function (resultado) {
      var usuarioAuth = resultado.data.user;
      if (!usuarioAuth) return;

      supabaseClient
        .from('usuarios')
        .select('nome')
        .eq('id', usuarioAuth.id)
        .single()
        .then(function (resultado2) {
          if (resultado2.error || !resultado2.data || !resultado2.data.nome) return;

          var iniciais = calcularIniciais(resultado2.data.nome);

          if (iniciais) {
            avatarButton.textContent = iniciais;
          }
        });
    });
  }

  /* =======================================================================
     5. SIDEBAR MOBILE (abrir/fechar em telas menores)
     ======================================================================= */
  var sidebar = document.getElementById('sidebar');
  var sidebarBackdrop = document.getElementById('sidebarBackdrop');
  var menuToggle = document.getElementById('menuToggle');

  function closeSidebar() {
    if (sidebar) sidebar.classList.remove('is-open');
    if (sidebarBackdrop) sidebarBackdrop.classList.remove('is-open');
  }

  if (menuToggle && sidebar && sidebarBackdrop) {
    menuToggle.addEventListener('click', function (event) {
      event.stopPropagation();
      sidebar.classList.toggle('is-open');
      sidebarBackdrop.classList.toggle('is-open');
    });
    sidebarBackdrop.addEventListener('click', closeSidebar);
  }

  /* =======================================================================
     5.1. CONTEXTO DE ESPAÇO — mantém o ?espaco_id= ao navegar pela sidebar
     -------------------------------------------------------------------------
     Sem isso, ir de "Painel" pra "Configurações" pelo menu lateral perderia
     de vista qual espaço está aberto no momento.
     ======================================================================= */
  var sidebarNav = document.querySelector('.sidebar__nav');
  if (sidebarNav) {
    var parametrosAtuais = new URLSearchParams(window.location.search);
    var espacoIdAtual = parametrosAtuais.get('espaco_id');

    if (espacoIdAtual) {
      sidebarNav.querySelectorAll('a.sidebar__link').forEach(function (link) {
        var destino = new URL(link.href);
        destino.searchParams.set('espaco_id', espacoIdAtual);
        link.href = destino.toString();
      });
    }
  }

  /* =======================================================================
     5.2. MOSTRAR/OCULTAR SENHA
     -------------------------------------------------------------------------
     Qualquer botão com [data-toggle-senha="idDoCampo"] vira um alternador
     de visibilidade pra aquele campo de senha. Reaproveitável em qualquer
     página, sem precisar repetir esse JS toda vez.
     ======================================================================= */
  document.querySelectorAll('[data-toggle-senha]').forEach(function (botao) {
    var campo = document.getElementById(botao.getAttribute('data-toggle-senha'));
    if (!campo) return;

    botao.addEventListener('click', function () {
      var estaEscondida = campo.type === 'password';
      campo.type = estaEscondida ? 'text' : 'password';
      botao.setAttribute('aria-label', estaEscondida ? 'Ocultar senha' : 'Mostrar senha');

      var iconeMostrar = botao.querySelector('.icone-senha-mostrar');
      var iconeOcultar = botao.querySelector('.icone-senha-ocultar');
      if (iconeMostrar && iconeOcultar) {
        iconeMostrar.style.display = estaEscondida ? 'none' : '';
        iconeOcultar.style.display = estaEscondida ? '' : 'none';
      }
    });
  });

  /* =======================================================================
     6. LINKS DA SIDEBAR AINDA NÃO IMPLEMENTADOS - AVISO DE "EM DESENVOLVIMENTO"
     ======================================================================= */
  document.querySelectorAll('[data-feature-toast]').forEach(function (link) {
    link.addEventListener('click', function (event) {
      event.preventDefault();
      showToast('Em desenvolvimento', 'Esta funcionalidade estará disponível em breve.');
    });
  });

  /* =======================================================================
     7. BOTÃO "SAIR" — encerra a sessão no Supabase e volta pra tela inicial
     ======================================================================= */
  var logoutButton = document.getElementById('logoutButton');
  if (logoutButton) {
    logoutButton.addEventListener('click', async function () {
      await supabaseClient.auth.signOut();
      window.location.href = 'index.html';
    });
  }

  /* =======================================================================
     8. HORÁRIO DE ATUALIZAÇÃO (dashboard) — apenas decorativo
     ======================================================================= */
  var updatedTime = document.getElementById('updatedTime');
  if (updatedTime) {
    var now = new Date();
    var horas = String(now.getHours()).padStart(2, '0');
    var minutos = String(now.getMinutes()).padStart(2, '0');
    updatedTime.textContent = horas + ':' + minutos;
  }

  /* =======================================================================
     9. TOAST DE BOAS-VINDAS (dashboard) — apenas para demonstrar o
     componente de toast em uso
     ======================================================================= */
  if (toastStack && sidebar) {
    setTimeout(function () {
      showToast('Bem-vindo ao PrintFlow', 'Conecte sua primeira impressora — Gerencie seu espaço.');
    }, 600);
  }

  /* =======================================================================
     10. ESTATÍSTICAS GERAIS (página inicial)
     -------------------------------------------------------------------------
     Substitui o antigo fetch('buscar_estatisticas.php') por uma chamada
     RPC à função estatisticas_gerais() no Supabase.
     ======================================================================= */
  if (document.getElementById("espacos")) {
    supabaseClient.rpc('estatisticas_gerais').then(function (resultado) {
      if (resultado.error) {
        console.error("Erro ao buscar estatísticas:", resultado.error);
        return;
      }

      var dados = resultado.data;

      document.getElementById("espacos").textContent = dados.espacos;
      document.getElementById("impressoras").textContent = dados.impressoras_cadastradas;
      document.getElementById("usuarios").textContent = dados.usuarios_cadastrados;
      document.getElementById("impressoes").textContent = dados.impressoes_totais;
    });
  }

  /* =======================================================================
     11. ESTATÍSTICAS DO ESPAÇO (dashboard)
     -------------------------------------------------------------------------
     Lê o espaço atual pela URL (?espaco_id=), a mesma que a seção 5.1
     preserva ao navegar pela sidebar, e busca as estatísticas REAIS desse
     espaço específico via RPC — não mais um id fixo.
     ======================================================================= */
  if (document.getElementById("estatisticaImpressoras")) {
    var espacoIdDashboard = new URLSearchParams(window.location.search).get('espaco_id');

    if (!espacoIdDashboard) {
      showToast('Atenção', 'Nenhum espaço selecionado. Escolha um em "Meus espaços".', 'error');
      setTimeout(function () { window.location.href = 'espacos.html'; }, 1500);
    } else {
      supabaseClient.rpc('estatisticas_espaco', { p_espaco_id: espacoIdDashboard }).then(function (resultado) {
        if (resultado.error) {
          console.error("Erro ao buscar estatísticas do espaço:", resultado.error);
          return;
        }

        var dados = resultado.data;

        if (!dados) {
          console.error("Espaço não encontrado.");
          return;
        }

        document.getElementById("estatisticaImpressoras").textContent = dados.impressoras;
        document.getElementById("estatisticaFilas").textContent = dados.filas;
        document.getElementById("estatisticaConcluidas").textContent = dados.concluidas;
        document.getElementById("estatisticaUsuarios").textContent = dados.usuarios;
      });
    }
  }

  /* =======================================================================
     12. ESTATÍSTICAS DE USUÁRIOS (usuarios.html)
     -------------------------------------------------------------------------
     Conta só os membros do espaço atual (via ?espaco_id=) — antes contava
     TODOS os usuários cadastrados no sistema, de qualquer espaço.
     Os totais de impressões e de filamento por usuário ficam agora na
     tabela de desempenho do dashboard.html.
     ======================================================================= */
  if (document.getElementById("estatisticaMembros")) {
    var espacoIdUsuarios = new URLSearchParams(window.location.search).get('espaco_id');

    if (!espacoIdUsuarios) {
      showToast('Atenção', 'Nenhum espaço selecionado. Escolha um em "Meus espaços".', 'error');
      setTimeout(function () { window.location.href = 'espacos.html'; }, 1500);
    } else {
      supabaseClient.rpc('estatisticas_usuarios', { p_espaco_id: espacoIdUsuarios }).then(function (resultado) {
        if (resultado.error) {
          console.error("Erro ao buscar estatísticas de usuários:", resultado.error);
          return;
        }

        var dados = resultado.data;

        document.getElementById("estatisticaMembros").textContent = dados.total_membros;
      });
    }
  }

  /* =======================================================================
     13. BOTÃO "VOLTAR PRO ESPAÇO" (topbar do dashboard)
     -------------------------------------------------------------------------
     Mostra o nome do espaço atual no botão que leva de volta pra tela de
     Espaços. Usa obterPermissoes() (detalhes_espaco em cache), a mesma
     chamada que as permissões abaixo — não faz duas requisições.
     ======================================================================= */
  if (document.getElementById("voltarEspacoNome")) {
    obterPermissoes().then(function (dados) {
      if (!dados) return;
      document.getElementById("voltarEspacoNome").textContent = dados.nome;
    });
  }

  /* =======================================================================
     14. PERMISSÕES POR CARGO (sidebar + botões)
     -------------------------------------------------------------------------
     - Link "Configurações" da sidebar: só aparece para Donos.
     - Qualquer elemento com data-requer-cargo="Dono,Operador" só aparece
       para os cargos listados.
     Começam escondidos e são revelados só depois de confirmar o cargo, pra
     nunca "piscar" na tela um botão que a pessoa não pode usar.
     ======================================================================= */
  var linkConfiguracoes = document.querySelector('.sidebar__link[href*="configuracoes.html"]');
  var elementosRestritos = document.querySelectorAll('[data-requer-cargo]');

  if (linkConfiguracoes || elementosRestritos.length) {
    if (linkConfiguracoes) linkConfiguracoes.style.display = 'none';
    elementosRestritos.forEach(function (el) { el.style.display = 'none'; });

    obterPermissoes().then(function (dados) {
      if (!dados) return;

      if (linkConfiguracoes && dados.cargo === 'Dono') {
        linkConfiguracoes.style.display = '';
      }

      elementosRestritos.forEach(function (el) {
        var permitidos = el.getAttribute('data-requer-cargo').split(',').map(function (c) { return c.trim(); });
        if (permitidos.indexOf(dados.cargo) !== -1) {
          el.style.display = '';
        }
      });
    });
  }

});


/* =========================================================================
   NOTIFICAÇÕES (sino ao lado do avatar)
   -------------------------------------------------------------------------
   Cria o sino à esquerda do avatar em qualquer página que tenha o avatar
   (navbar simples ou topbar do dashboard) e mostra as notificações do
   usuário logado, vindas da RPC listar_notificacoes().

   Hoje existe um tipo: 'convite' ("Fulano convidou você para um espaço.
   Ver Mais"). O "Ver Mais" abre espacos.html?convite=TOKEN, que pergunta
   se a pessoa quer entrar no espaço.
   ========================================================================= */

// Endereço público do site (GitHub Pages): usado para montar o link do "Ver Mais"
var URL_PUBLICA_SITE = 'https://viniiaguilherme.github.io/PrintFlow/';

var notificacoesAssinatura = null; // evita redesenhar o painel se nada mudou

function renderizarNotificacoes(lista) {
  var corpo = document.getElementById('notifLista');
  var ponto = document.querySelector('#notifButton .notif-dot');
  if (!corpo) return;
  lista = lista || [];

  function esc(t) {
    var d = document.createElement('div');
    d.textContent = t == null ? '' : String(t);
    return d.innerHTML;
  }

  function fmtData(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  if (!lista.length) {
    corpo.innerHTML =
      '<div class="notif-empty">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 00-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0z"/></svg>' +
        '<span>Nenhuma notificação por enquanto.</span>' +
      '</div>';
    if (ponto) ponto.style.display = 'none';
    return;
  }

  corpo.innerHTML = lista.map(function (n) {
    var nome = n.remetente_nome || 'Alguém';
    var texto, classe = '';

    if (n.tipo === 'erro_impressao') {
      // Alerta de erro: avisa quem pôs a impressão na fila e quem a enviou à impressora
      classe = ' notif-item--erro';
      texto = '<strong>' + esc(nome) + '</strong> marcou erro em <strong>' + esc(n.titulo || 'uma impressão') + '</strong>' +
        (n.impressora_nome ? ' na impressora <strong>' + esc(n.impressora_nome) + '</strong>' : '') +
        (n.espaco_nome ? ' do espaço <strong>' + esc(n.espaco_nome) + '</strong>' : '') + '. ' +
        (n.espaco_id
          ? '<a class="notif-item__link" href="fila.html?espaco_id=' + encodeURIComponent(n.espaco_id) + '">Ver fila</a>'
          : '');
    } else {
      // Convite para um espaço
      var acao;
      if (n.valido && n.token) {
        var href = URL_PUBLICA_SITE + 'espacos.html?convite=' + encodeURIComponent(n.token);
        acao = '<a class="notif-item__link" href="' + esc(href) + '">Ver Mais</a>';
      } else {
        acao = '<span class="notif-item__expired">Convite expirado ou já utilizado.</span>';
      }
      texto = '<strong>' + esc(nome) + '</strong> convidou você para um espaço. ' + acao;
    }

    return '<div class="notif-item' + classe + (n.lida ? '' : ' is-unread') + '">' +
      '<span class="avatar avatar-sm">' + esc(calcularIniciais(nome)) + '</span>' +
      '<div class="notif-item__text">' + texto +
        '<span class="notif-item__time">' + esc(fmtData(n.criada_em)) + '</span></div>' +
    '</div>';
  }).join('');
  if (ponto) ponto.style.display = lista.some(function (n) { return !n.lida; }) ? '' : 'none';
}

function carregarNotificacoes() {
  if (typeof supabaseClient === 'undefined' || !document.getElementById('notifButton')) return Promise.resolve();

  return supabaseClient.auth.getSession().then(function (s) {
    if (!s.data.session) return; // deslogado (ex.: página inicial): nada a buscar
    return supabaseClient.rpc('listar_notificacoes').then(function (r) {
      if (r.error) return;
      var assinatura = JSON.stringify(r.data || []);
      if (assinatura === notificacoesAssinatura) return;
      notificacoesAssinatura = assinatura;
      renderizarNotificacoes(r.data || []);
    });
  });
}

document.addEventListener('DOMContentLoaded', function () {
  var avatarButton = document.getElementById('avatarButton');
  if (!avatarButton || document.getElementById('notifButton')) return;

  var avatarWrap = avatarButton.closest('.dropdown');
  if (!avatarWrap) return;

  // A topbar do dashboard já traz um .dropdown com #notifMenu (sem botão);
  // nas demais páginas (navbar simples) o dropdown é criado aqui.
  var menu = document.getElementById('notifMenu');
  var wrap = menu ? menu.closest('.dropdown') : null;
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'dropdown';
    menu = document.createElement('div');
    menu.id = 'notifMenu';
    menu.className = 'dropdown__menu';
    wrap.appendChild(menu);
    avatarWrap.parentNode.insertBefore(wrap, avatarWrap);
  }
  wrap.classList.add('dropdown--notif');
  menu.classList.add('dropdown__menu--notif');
  menu.innerHTML = '<div class="notif-head">Notificações</div><div id="notifLista"></div>';

  var btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'notifButton';
  btn.className = 'btn-icon topbar__icon-btn notif-btn';
  btn.setAttribute('aria-label', 'Notificações');
  btn.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 00-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 01-3.46 0z"/></svg>' +
    '<span class="notif-dot" style="display:none;"></span>';
  wrap.insertBefore(btn, menu);

  btn.addEventListener('click', function (event) {
    event.stopPropagation();
    var aberto = menu.classList.contains('is-open');
    document.querySelectorAll('.dropdown__menu.is-open').forEach(function (m) {
      m.classList.remove('is-open');
    });
    if (aberto) return;

    menu.classList.add('is-open');

    // Ao abrir, as não lidas passam a lidas no banco e o pontinho some
    // (o destaque das novas continua até a próxima atualização da lista).
    var ponto = btn.querySelector('.notif-dot');
    if (ponto && ponto.style.display !== 'none') {
      ponto.style.display = 'none';
      supabaseClient.rpc('marcar_notificacoes_lidas').then(function () {});
    }
  });
  // Clicar dentro do painel não deve fechá-lo (os links "Ver Mais" seguem normalmente)
  menu.addEventListener('click', function (event) { event.stopPropagation(); });

  // Na página inicial o avatar fica escondido até haver sessão: o sino acompanha
  wrap.style.display = avatarWrap.style.display;
  new MutationObserver(function () {
    wrap.style.display = avatarWrap.style.display;
  }).observe(avatarWrap, { attributes: true, attributeFilter: ['style'] });

  renderizarNotificacoes([]);
  carregarNotificacoes();

  // Atualiza sozinho: a cada 30 s (aba visível) e quando a pessoa volta para a aba
  setInterval(function () { if (!document.hidden) carregarNotificacoes(); }, 30000);
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) carregarNotificacoes();
  });
});
