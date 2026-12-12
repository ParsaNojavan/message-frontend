import {
  Component,
  EventEmitter,
  Output,
  signal,
  computed,
  inject,
  Pipe,
  PipeTransform
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { provideIcons, NgIconComponent } from '@ng-icons/core';
import {
  lucideSearch,
  lucideClock,
  lucideSmile,
  lucideHeart,
  lucideHand,
  lucideTrees,
  lucideUtensils,
  lucidePlane,
  lucideLightbulb,
  lucideFlag,
  lucideX
} from '@ng-icons/lucide';
import compactEmojis from 'emojibase-data/en/compact.json';

export interface EmojiEntry {
  unicode: string;
  label: string;
  keywords: string[];
  category: string;
}

export interface EmojiCategoryTab {
  id: string;
  label: string;
  icon: string;
}

@Pipe({
  name: 'appleEmojiImg',
  standalone: true
})
export class AppleEmojiImgPipe implements PipeTransform {
  private readonly sanitizer = inject(DomSanitizer);

  private toCodePoints(emoji: string): string {
    return Array.from(emoji)
      .map(char => char.codePointAt(0)!)
      .filter(cp => cp !== 0xfe0f)
      .map(cp => cp.toString(16))
      .join('-');
  }

  transform(emoji: string | null | undefined, sizeClass = 'size-6'): SafeHtml {
    if (!emoji) return '';
    const code = this.toCodePoints(emoji);
    const src = `https://cdn.jsdelivr.net/npm/emoji-datasource-apple@15.1.2/img/apple/64/${code}.png`;
    const html = `<img src="${src}" alt="${emoji}" loading="lazy" onerror="this.replaceWith(document.createTextNode(this.alt))" class="${sizeClass} object-contain select-none pointer-events-none" />`;
    return this.sanitizer.bypassSecurityTrustHtml(html);
  }
}

const RECENT_STORAGE_KEY = 'nojavan_recent_apple_emojis_v1';

// Emojibase group IDs:
// 0: Smileys & Emotion
// 1: People & Body (Hands / Gestures / People)
// 2: Component
// 3: Animals & Nature
// 4: Food & Drink
// 5: Travel & Places
// 6: Activities
// 7: Objects
// 8: Symbols (Hearts & Symbols)
// 9: Flags
function mapGroupToTab(group?: number): string | null {
  switch (group) {
    case 0:
      return 'smileys';
    case 1:
      return 'hands';
    case 3:
      return 'nature';
    case 4:
      return 'food';
    case 5:
    case 6:
      return 'travel';
    case 7:
      return 'objects';
    case 8:
      return 'symbols';
    case 9:
      return 'flags';
    default:
      return null;
  }
}

function buildFullCatalog(): EmojiEntry[] {
  const rawList = compactEmojis as Array<{
    unicode: string;
    label?: string;
    tags?: string[];
    group?: number;
    skins?: Array<{ unicode: string; label?: string; tags?: string[] }>;
  }>;

  const entries: EmojiEntry[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    const tab = mapGroupToTab(item.group);
    if (!tab || !item.unicode || seen.has(item.unicode)) continue;
    seen.add(item.unicode);

    entries.push({
      unicode: item.unicode,
      label: item.label || item.unicode,
      keywords: item.tags || [],
      category: tab
    });
  }

  return entries;
}

const EMOJI_CATALOG: EmojiEntry[] = buildFullCatalog();

@Component({
  selector: 'app-apple-emoji-picker',
  standalone: true,
  imports: [CommonModule, FormsModule, NgIconComponent, AppleEmojiImgPipe],
  providers: [
    provideIcons({
      lucideSearch,
      lucideClock,
      lucideSmile,
      lucideHeart,
      lucideHand,
      lucideTrees,
      lucideUtensils,
      lucidePlane,
      lucideLightbulb,
      lucideFlag,
      lucideX
    })
  ],
  template: `
    <div class="flex flex-col w-full h-full bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 select-none">
      <!-- Search Bar -->
      <div class="p-2.5 border-b border-zinc-200/80 dark:border-zinc-800/80 shrink-0">
        <div class="relative flex items-center">
          <ng-icon name="lucideSearch" class="text-zinc-400 text-sm absolute start-3 pointer-events-none"></ng-icon>
          <input
            type="text"
            [ngModel]="searchQuery()"
            (ngModelChange)="searchQuery.set($event)"
            placeholder="Search all emojis..."
            dir="auto"
            class="w-full bg-zinc-100 dark:bg-zinc-800/80 text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 text-xs rounded-full py-1.5 ps-8 pe-7 border border-transparent focus:bg-white dark:focus:bg-zinc-900 focus:border-emerald-500 outline-none transition-all"
          />
          @if (searchQuery()) {
            <button
              type="button"
              (click)="searchQuery.set('')"
              class="absolute end-2 size-5 rounded-full text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 flex items-center justify-center cursor-pointer"
            >
              <ng-icon name="lucideX" class="text-xs"></ng-icon>
            </button>
          }
        </div>
      </div>

      <!-- Category Tabs -->
      @if (!searchQuery().trim()) {
        <div class="flex items-center justify-between px-1.5 py-1 border-b border-zinc-200/70 dark:border-zinc-800/70 shrink-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          @for (tab of categories; track tab.id) {
            <button
              type="button"
              (click)="activeCategory.set(tab.id)"
              [title]="tab.label"
              class="relative flex items-center justify-center size-8 rounded-lg transition-colors cursor-pointer shrink-0"
              [ngClass]="activeCategory() === tab.id
                ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10'
                : 'text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800'"
            >
              <ng-icon [name]="tab.icon" class="text-base"></ng-icon>
              @if (activeCategory() === tab.id) {
                <span class="absolute bottom-0.5 inset-x-2 h-0.5 rounded-full bg-emerald-500"></span>
              }
            </button>
          }
        </div>
      }

      <!-- Emoji Grid -->
      <div class="flex-1 overflow-y-auto p-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        @if (displayedEmojis().length === 0) {
          <div class="h-full flex flex-col items-center justify-center text-center px-4 text-zinc-400 dark:text-zinc-500">
            <span class="text-xs font-medium">No emoji found</span>
          </div>
        } @else {
          <div class="mb-1.5 px-1 flex items-center justify-between">
            <span class="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
              {{ currentSectionTitle() }}
            </span>
            <span class="text-[10px] text-zinc-400 dark:text-zinc-500 tabular-nums">
              {{ displayedEmojis().length }}
            </span>
          </div>
          <div class="grid grid-cols-8 gap-1">
            @for (item of displayedEmojis(); track item.unicode) {
              <button
                type="button"
                (click)="selectEmoji(item.unicode)"
                [title]="item.label"
                class="aspect-square rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-90 flex items-center justify-center transition-all cursor-pointer"
              >
                <span class="inline-flex items-center justify-center" [innerHTML]="item.unicode | appleEmojiImg:'size-6'"></span>
              </button>
            }
          </div>
        }
      </div>
    </div>
  `
})
export class AppleEmojiPickerComponent {
  @Output() emojiClick = new EventEmitter<{ detail: { unicode: string } }>();

  searchQuery = signal('');
  activeCategory = signal<string>('smileys');
  recentEmojis = signal<string[]>(this.loadRecent());

  readonly categories: EmojiCategoryTab[] = [
    { id: 'recent', label: 'Recent', icon: 'lucideClock' },
    { id: 'smileys', label: 'Smileys & Emotion', icon: 'lucideSmile' },
    { id: 'hands', label: 'People & Gestures', icon: 'lucideHand' },
    { id: 'nature', label: 'Animals & Nature', icon: 'lucideTrees' },
    { id: 'food', label: 'Food & Drink', icon: 'lucideUtensils' },
    { id: 'travel', label: 'Travel & Activities', icon: 'lucidePlane' },
    { id: 'objects', label: 'Objects', icon: 'lucideLightbulb' },
    { id: 'symbols', label: 'Hearts & Symbols', icon: 'lucideHeart' },
    { id: 'flags', label: 'Flags', icon: 'lucideFlag' }
  ];

  readonly currentSectionTitle = computed(() => {
    if (this.searchQuery().trim()) return 'Search Results';
    return this.categories.find(c => c.id === this.activeCategory())?.label || 'Emojis';
  });

  readonly displayedEmojis = computed<EmojiEntry[]>(() => {
    const q = this.searchQuery().trim().toLowerCase();
    if (q) {
      return EMOJI_CATALOG.filter(
        e =>
          e.label.toLowerCase().includes(q) ||
          e.unicode.includes(q) ||
          e.keywords.some(k => k.toLowerCase().includes(q))
      ).slice(0, 240);
    }

    const cat = this.activeCategory();
    if (cat === 'recent') {
      return this.recentEmojis().map(u => {
        const found = EMOJI_CATALOG.find(item => item.unicode === u);
        return found || { unicode: u, label: u, keywords: [], category: 'recent' };
      });
    }

    return EMOJI_CATALOG.filter(e => e.category === cat);
  });

  selectEmoji(unicode: string): void {
    this.saveRecent(unicode);
    this.emojiClick.emit({ detail: { unicode } });
  }

  private loadRecent(): string[] {
    try {
      const raw = localStorage.getItem(RECENT_STORAGE_KEY);
      if (!raw) return ['❤️', '😂', '🔥', '👍', '😍', '🙏', '🎉', '✨'];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.length > 0
        ? parsed.slice(0, 24)
        : ['❤️', '😂', '🔥', '👍', '😍', '🙏', '🎉', '✨'];
    } catch {
      return ['❤️', '😂', '🔥', '👍', '😍', '🙏', '🎉', '✨'];
    }
  }

  private saveRecent(unicode: string): void {
    const updated = [unicode, ...this.recentEmojis().filter(u => u !== unicode)].slice(0, 24);
    this.recentEmojis.set(updated);
    try {
      localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // ignore storage errors
    }
  }
}