import { Component, computed, inject, input, signal, OnDestroy, afterNextRender, Injector } from '@angular/core';
import { CommonModule, DOCUMENT } from '@angular/common';
import { RouterModule, Router } from '@angular/router';

import { TranslationService } from '../services/translation.service';
import { SafeHtmlPipe } from '../components/pipes/safe-html.pipe';
import { NgOptimizedImage } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { ContentService } from '../services/content.service';
import { DiscoveryLog } from '../data/system-log-discovery';
import { LOG_TOPICS, LogTopic, matchesLogTopic } from '../data/system-log-topics';
import { compareEditorialOrder } from '../data/system-log-order';

@Component({
  selector: 'app-storytelling',
  standalone: true,
  imports: [CommonModule, RouterModule, SafeHtmlPipe, NgOptimizedImage],
  templateUrl: './app-storytelling.html',
  styleUrls: ['./app-storytelling.scss']
})
export class StorytellingComponent implements OnDestroy {

  private router = inject(Router);
  public translate = inject(TranslationService);
  private document = inject(DOCUMENT);

  readonly logs = input<any[]>([]);
  readonly topics = LOG_TOPICS;
  readonly selectedTopic = signal<LogTopic>('all');
  readonly topicState = signal<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  private readonly topicMetadata = signal<DiscoveryLog[]>([]);
  private readonly injector = inject(Injector);
  private destroyed = false;
  readonly visibleLogs = computed(() => {
    if (this.selectedTopic() === 'all') return this.logs();
    return [...this.topicMetadata()]
      .filter(log => matchesLogTopic(log, this.selectedTopic()))
      .sort(compareEditorialOrder).slice(0, 3)
      .map(log => ({ id: log.id, date: log.date, image: log.image,
        pt: { title: log.pt.title || log.en.title, description: log.pt.summary || log.en.summary },
        en: { title: log.en.title || log.pt.title, description: log.en.summary || log.pt.summary } }));
  });

  async selectTopic(topic: LogTopic): Promise<void> {
    this.selectedTopic.set(topic);
    if (topic === 'all' || this.topicState() === 'loading' || this.topicState() === 'ready') return;
    this.topicState.set('loading');
    try {
      const logs = await firstValueFrom(this.injector.get(ContentService).getLogDiscoveryMetadata());
      if (this.destroyed) return;
      this.topicMetadata.set(logs);
      // Existing service returns [] on failure; do not present it as a proven empty corpus.
      this.topicState.set(logs.length ? 'ready' : 'unavailable');
    } catch {
      if (!this.destroyed) this.topicState.set('unavailable');
    }
  }
  public isJonahMode = signal<boolean>(false);
  private themeObserver: MutationObserver | undefined;

  constructor() {
    // 🛡️ TRAVA TÁTICA: Sincroniza o estado do tema e inicializa o observador apenas após a hidratação (DOM Estável)
    afterNextRender(() => {
      this.isJonahMode.set(this.document.body.classList.contains('mode-jonah'));

      this.themeObserver = new MutationObserver(() => {
        this.isJonahMode.set(this.document.body.classList.contains('mode-jonah'));
      });

      this.themeObserver.observe(this.document.body, {
        attributes: true,
        attributeFilter: ['class']
      });
    });
  }

  ngOnDestroy() {
    this.destroyed = true;
    this.themeObserver?.disconnect();
  }

  getEventContent(event: any) {
    let content = this.translate.isPt() ? event.pt : event.en;
    if (!content || !content.description) return content;

    let processedContent = { ...content };

    // 🛡️ MOTOR DE DESTRUIÇÃO FÍSICA: Remove as notas se não for o caos, erradicando o cloaking.
    if (!this.isJonahMode()) {
      // A expressão limpa fisicamente tags <div>, <p> ou <span> que possuam 'jonah-note' em suas classes.
      processedContent.description = processedContent.description.replace(/<(div|p|span)[^>]*class=["']?[^"']*jonah-note[^"']*["']?[^>]*>[\s\S]*?<\/\1>/gi, '');
    }

    return processedContent;
  }

  toggleLog(event: any) {
    event.isExpanded = !event.isExpanded;
  }

  navigateToArchive() {
    this.router.navigate(['/logs-archive']);
  }
}
