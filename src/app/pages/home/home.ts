import { Component, ElementRef, Inject, OnInit, OnDestroy, signal, effect, HostListener, inject, PLATFORM_ID, ChangeDetectorRef, afterNextRender, Injector, ViewChild } from '@angular/core';
import { DOCUMENT, CommonModule, isPlatformBrowser } from '@angular/common';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { Router, RouterLink } from '@angular/router';

// Seus Imports
import { TranslationService } from '../../services/translation.service';
import { CONTACT_DATA, HOME_DATA } from '../../data/app-data';
import { UplinkTerminalComponent } from "../../components/uplink-terminal/uplink-terminal";
import { SeoService } from '../../services/seo.service';
import { TrackingService } from '../../services/tracking.service';


@Component({
  selector: 'app-home',
  standalone: true,
  imports: [CommonModule, MatButtonModule, UplinkTerminalComponent, RouterLink],
  templateUrl: './home.html',
  styleUrl: './home.scss'
})
export class Home implements OnInit, OnDestroy {
  @ViewChild('terminalTrigger') private terminalTrigger?: ElementRef<HTMLButtonElement>;
  isBrowser: any;

// 2. A porta dos fundos tática atualizada
  forcarModoJonah() {
    if (isPlatformBrowser(this.platformId)) {
      // Injeta ou remove a ferrugem do sistema
      this.document.body.classList.toggle('mode-jonah');

      // Atualiza a nossa variável de controle instantaneamente
      const isJonah = this.document.body.classList.contains('mode-jonah');
      this.isJonahMode.set(isJonah);

      // 🛡️ Sincroniza com o ecossistema global e persiste a escolha
      localStorage.setItem('rqs-theme', isJonah ? 'jonah' : 'broklin');
      this.document.defaultView?.dispatchEvent(new CustomEvent('theme-changed'));

      // O log do console atualizado
      if (this.isJonahMode()) {
        console.warn('⚠️ [ALERTA DE SISTEMA] O arquivo corrompido MODO_JONAH.bat comprometeu a interface.');
      } else {
        console.log('🛡️ [SISTEMA RESTAURADO] Ameaça isolada. Protocolo Neon reativado.');
      }
    }
  }

executarQuickhack(targetId: string) {
  if (isPlatformBrowser(this.platformId)) {
    const element = this.document.getElementById(targetId);

    if (element) {
      // 🛡️ O SALTO QUÂNTICO: Troque 'smooth' por 'auto'.
      // O teletransporte não acorda os @defer do meio do caminho!
      element.scrollIntoView({ behavior: 'auto', block: 'start' });

      // ⚡ Radar Estabilizador Curto
      // A seção de Contato vai acordar e esticar um pouco.
      // O radar dá pequenos "snaps" invisíveis para garantir que a tela não saia do lugar.
      let varreduras = 0;
      const radarInterval = setInterval(() => {
        const alvo = this.document.getElementById(targetId);
        if (alvo) {
          alvo.scrollIntoView({ behavior: 'auto', block: 'start' });
        }

        varreduras++;
        if (varreduras >= 4) { // 2 segundos são suficientes para o Contato renderizar
          clearInterval(radarInterval);
        }
      }, 500);

    } else {
      console.warn(`[FALHA DE SISTEMA] Sinalizador "${targetId}" offline. Saltando para a raiz...`);
      this.router.navigate(['/'], { fragment: targetId });
    }
  }
}

  showUplink = false; // Controle do Modal
 private bodyOverflowBeforeUplink = '';
 isJonahMode = signal<boolean>(false); // 🛡️ SSR FIX: Padrão Broklin para alinhar hidratação do Servidor
 public currentMode: 'broklin' | 'jonah' = 'broklin';


  // Função que o botão chama
  triggerUplink() {
    this.trackHomeAction('HOME_TERMINAL_OPEN');
    if (isPlatformBrowser(this.platformId)) {
      this.bodyOverflowBeforeUplink = this.document.body.style.overflow;
      this.document.body.style.overflow = 'hidden';
    }
    this.showUplink = true;
  }

  // Função que o modal chama quando fecha
  closeUplink() {
    this.showUplink = false;
    this.restoreBodyScroll();
    this.terminalTrigger?.nativeElement.focus();
  }

  trackHomeAction(eventName: 'HOME_UNIVERSE_CLICK' | 'HOME_TERMINAL_OPEN') {
    this.trackingService.trackCustomEvent(eventName, { location: 'home_hero' });
  }
currentLanguage: any;

  // --- INJEÇÕES NOVAS ---
  private injector = inject(Injector);
  private sanitizer = inject(DomSanitizer);
  private cdr = inject(ChangeDetectorRef);
  private router = inject(Router);

    // --- SEU CÓDIGO ANTIGO (TEXTOS) ---
  private homeSignal = signal<any>({});
  private contactSignal = signal<any>({});
  private themeObserver: MutationObserver | undefined;
  private seoService = inject(SeoService);
  private trackingService = inject(TrackingService);

  constructor(
    public translate: TranslationService,
    @Inject(DOCUMENT) private document: Document,
    @Inject(PLATFORM_ID) private platformId: Object
  ) {
    // 1. Reage se o idioma mudar
    effect(() => {
      this.updateContent();
    });

    // 🛡️ TRAVA TÁTICA: O Observer e a leitura do DOM iniciam APENAS após a hidratação (DOM Estável)
    afterNextRender(() => {
      this.isJonahMode.set(this.document.body.classList.contains('mode-jonah'));
      this.updateContent(); // 🛡️ Sincroniza os textos (Broklin/Jonah) com segurança

      this.themeObserver = new MutationObserver(() => {
        this.isJonahMode.set(this.document.body.classList.contains('mode-jonah')); // Sincroniza o sinal com o DOM
        this.updateContent();
      });

      this.themeObserver.observe(this.document.body, {
        attributes: true,
        attributeFilter: ['class']
      });
    });
  }

  ngOnInit() {
    if (this.router.url === '/') {
    const isPt = this.translate.isPt();
    this.document.documentElement.lang = isPt ? 'pt-BR' : 'en-US';

    // 🛡️ MOTOR DE AUTORIDADE CENTRALIZADO
    this.seoService.updateMetaTags({
      title: isPt
        ? 'Música, Tecnologia & Cultura Cyberpunk'
        : 'Music, Technology & Cyberpunk Culture',
      description: isPt
        ? 'Música eletrônica, engenharia de software, literatura e arte digital no universo cyberpunk autoral da RaQuel Synths.'
        : 'Electronic music, software engineering, literature and digital art in the original RaQuel Synths cyberpunk universe.',
      ogDescription: isPt
        ? 'Explore música, tecnologia, literatura e cultura cyberpunk no universo RaQuel Synths.'
        : 'Explore music, technology, literature and cyberpunk culture in the RaQuel Synths universe.',
      twitterDescription: isPt
        ? 'Explore música, tecnologia, literatura e cultura cyberpunk no universo RaQuel Synths.'
        : 'Explore music, technology, literature and cyberpunk culture in the RaQuel Synths universe.',
      imageAlt: isPt
        ? 'Broklin Garpeter e Jonah Cyperfield representando Blue Team e Red Team no universo cyberpunk RaQuel Synths.'
        : 'Broklin Garpeter and Jonah Cyperfield representing Blue Team and Red Team in the RaQuel Synths cyberpunk universe.',
      url: 'https://raquelsynths.com/', // 🔥 O CARIMBO CANÔNICO FICA AQUI!
      type: 'website'
    });

    // 🚀 GRAFO DA PÁGINA: entidades artística e operacional com IDs estáveis.
    this.seoService.setJsonLdGraph([
      {
        '@type': 'MusicGroup',
        '@id': 'https://raquelsynths.com/#musicgroup',
        name: 'RaQuel Synths',
        alternateName: 'RQS',
        url: 'https://raquelsynths.com/',
        logo: 'https://raquelsynths.com/rqs-logo.webp',
        description: isPt
          ? 'Banda virtual e universo transmídia de ficção científica cyberpunk.'
          : 'Virtual band and cyberpunk sci-fi transmedia universe.',
        sameAs: [
          'https://www.youtube.com/@raquelsynths'
        ]
      },
      {
        '@type': 'Organization',
        '@id': 'https://raquelsynths.com/#organization',
        name: 'RaQuel Synths',
        url: 'https://raquelsynths.com/',
        logo: 'https://raquelsynths.com/rqs-logo.webp'
      }
    ]);

    // Inicializa conteúdo dinâmico
    this.updateContent();
  }
}

  ngOnDestroy() {
    this.themeObserver?.disconnect();
    this.restoreBodyScroll();
  }

  private restoreBodyScroll(): void {
    if (isPlatformBrowser(this.platformId)) {
      this.document.body.style.overflow = this.bodyOverflowBeforeUplink;
    }
  }

  // 👇 ATUALIZA TUDO (TEXTO + MÚSICA)
  updateContent() {

    // A. ATUALIZA TEXTOS (SEU CÓDIGO)
    const lang = this.translate.isPt() ? 'pt' : 'en';
    const rawHome = HOME_DATA[lang];
    const isJonahModeActive = this.isJonahMode(); // 🛡️ Usa a Single Source of Truth reativa!

    this.homeSignal.set({
      title: rawHome.title,
      subtitle: isJonahModeActive ? (rawHome as any).subtitleJonah || rawHome.subtitle : rawHome.subtitle,
      cta: isJonahModeActive ? (rawHome as any).ctaJonah || rawHome.cta : rawHome.cta
    });

    this.contactSignal.set(CONTACT_DATA[lang]);

  }
  // --- SEUS GETTERS E HELPERS ORIGINAIS ---

  get navText() { return this.homeSignal(); }
  get contactText() { return this.contactSignal(); }
}
