import { AsyncPipe, DatePipe } from '@angular/common';
import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { toObservable } from '@angular/core/rxjs-interop';
import { distinctUntilChanged, map, startWith, switchMap } from 'rxjs';
import { ContentService } from '../../services/content.service';
import { TranslationService } from '../../services/translation.service';
import { buildLogDiscovery, DiscoveryLog, localizedDiscovery } from '../../data/system-log-discovery';
import { EDITORIAL_TAGS, EditorialTag, editorialTagHashtag } from '../../data/system-log-tags';

@Component({
  selector: 'app-log-discovery',
  standalone: true,
  imports: [AsyncPipe, DatePipe, RouterLink],
  templateUrl: './log-discovery.html',
  styleUrl: './log-discovery.scss'
})
export class LogDiscoveryComponent {
  readonly logId = input.required<string>();
  protected readonly translate = inject(TranslationService);
  private readonly content = inject(ContentService);
  protected readonly discovery$ = toObservable(this.logId).pipe(
    distinctUntilChanged(),
    switchMap(id => this.content.getLogDiscoveryMetadata().pipe(
      map(logs => buildLogDiscovery(id, logs)),
      startWith(null)
    ))
  );
  protected localized(log: DiscoveryLog) { return localizedDiscovery(log, this.translate.isPt()); }
  protected tagLabel(tag: EditorialTag): string {
    return this.translate.isPt() ? EDITORIAL_TAGS[tag].pt : EDITORIAL_TAGS[tag].en;
  }
  protected tagHashtag(tag: EditorialTag): string { return editorialTagHashtag(tag, this.translate.isPt()); }
}
