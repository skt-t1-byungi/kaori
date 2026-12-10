import {
  Action,
  ActionPanel,
  Cache,
  Form,
  Icon,
  List,
  Toast,
  getPreferenceValues,
  showToast,
  useNavigation,
} from '@raycast/api';
import type { SearchMode } from '@kaori/contract';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  DEBOUNCE_MS,
  DEFAULT_INBOX_PATH,
  appendInboxEntry,
  fetchRandom,
  fetchSearch,
  reportCopy,
  resolveApiUrl,
  type KaomojiItem,
} from './client';

interface Preferences {
  apiUrl?: string;
  lang?: string;
  inboxPath?: string;
}

const cache = new Cache({ namespace: 'kaori' });

function InboxForm({ initialQuery, inboxPath }: { initialQuery: string; inboxPath: string }) {
  const { pop } = useNavigation();
  const [text, setText] = useState('');
  const [query, setQuery] = useState(initialQuery);
  const [note, setNote] = useState('');

  const handleSubmit = () => {
    try {
      appendInboxEntry(inboxPath, { query, text, note });
      void showToast({ style: Toast.Style.Success, title: 'Saved to kaori inbox' });
      pop();
    } catch (err) {
      void showToast({
        style: Toast.Style.Failure,
        title: 'Failed to save',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  };

  return (
    <Form
      navigationTitle="Save Candidate to Inbox"
      actions={
        <ActionPanel>
          <Action.SubmitForm title="Save to Inbox" icon={Icon.Tray} onSubmit={handleSubmit} />
        </ActionPanel>
      }
    >
      <Form.TextField id="text" title="Kaomoji" placeholder="(=´ω`*=)♥ (optional)" value={text} onChange={setText} />
      <Form.TextField id="query" title="Query / Mood" placeholder="e.g. 겉으론 웃는데 속으론 빡침" value={query} onChange={setQuery} />
      <Form.TextField id="note" title="Note" placeholder="Optional context for pnpm review" value={note} onChange={setNote} />
    </Form>
  );
}

export default function SearchKaomojiCommand() {
  const prefs = getPreferenceValues<Preferences>();
  const baseUrl = useMemo(() => resolveApiUrl(prefs.apiUrl), [prefs.apiUrl]);
  const lang = prefs.lang ?? 'auto';
  const inboxPath = prefs.inboxPath?.trim() || DEFAULT_INBOX_PATH;

  const [searchText, setSearchText] = useState('');
  const [items, setItems] = useState<KaomojiItem[]>([]);
  const [mode, setMode] = useState<SearchMode | 'random'>('default');
  const [fromCache, setFromCache] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const delay = searchText.trim() ? DEBOUNCE_MS : 0;

    setIsLoading(true);
    const timer = setTimeout(() => {
      void fetchSearch({ baseUrl, rawQuery: searchText, lang, cache, signal: controller.signal })
        .then((res) => {
          if (abortRef.current !== controller) return;
          setItems(res.items);
          setMode(res.mode);
          setFromCache(res.fromCache);
        })
        .catch((err) => {
          if (abortRef.current !== controller || (err instanceof Error && err.name === 'AbortError')) return;
          void showToast({
            style: Toast.Style.Failure,
            title: 'kaori search failed',
            message: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => {
          if (abortRef.current === controller) setIsLoading(false);
        });
    }, delay);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [baseUrl, lang, searchText]);

  const shuffleRandom = useCallback(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setIsLoading(true);
    void fetchRandom({ baseUrl, lang, signal: controller.signal })
      .then((results) => {
        if (abortRef.current !== controller) return;
        setItems(results);
        setMode('random');
        setFromCache(false);
      })
      .catch((err) => {
        if (abortRef.current !== controller || (err instanceof Error && err.name === 'AbortError')) return;
        void showToast({ style: Toast.Style.Failure, title: 'Random fetch failed' });
      })
      .finally(() => {
        if (abortRef.current === controller) setIsLoading(false);
      });
  }, [baseUrl, lang]);

  const quickSaveInbox = useCallback(
    (fallbackText?: string) => {
      const trimmed = searchText.trim();
      try {
        appendInboxEntry(inboxPath, trimmed ? { query: trimmed, text: fallbackText } : { query: 'bookmark', text: fallbackText });
        void showToast({ style: Toast.Style.Success, title: 'Saved to inbox.jsonl', message: trimmed || fallbackText });
      } catch (err) {
        void showToast({
          style: Toast.Style.Failure,
          title: 'Could not save to inbox',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    },
    [inboxPath, searchText],
  );

  const sectionTitle =
    mode === 'default'
      ? 'Curated'
      : mode === 'random'
        ? 'Random Shuffle'
        : mode === 'lexical-fallback'
          ? 'Lexical Fallback'
          : fromCache
            ? 'Semantic (Cached 24h)'
            : 'Semantic';

  return (
    <List
      isLoading={isLoading}
      searchText={searchText}
      onSearchTextChange={setSearchText}
      searchBarPlaceholder="Describe the mood… (겉으론 웃는데 속으론 빡침, tysm, あざす)"
    >
      <List.Section title={sectionTitle} subtitle={`${items.length}`}>
        {items.map((item, idx) => (
          <List.Item
            key={item.id}
            title={item.text}
            subtitle={item.tags.slice(0, 4).join(' · ')}
            accessories={[
              { tag: item.category },
              ...(typeof item.score === 'number' && mode === 'semantic' ? [{ text: item.score.toFixed(2) }] : []),
            ]}
            actions={
              <ActionPanel>
                <Action.Paste
                  title="Paste Kaomoji"
                  content={item.text}
                  onPaste={() => reportCopy({ baseUrl, query: searchText, id: item.id, rank: idx + 1, mode })}
                />
                <Action.CopyToClipboard
                  title="Copy Kaomoji"
                  content={item.text}
                  shortcut={{ modifiers: ['cmd'], key: 'c' }}
                  onCopy={() => reportCopy({ baseUrl, query: searchText, id: item.id, rank: idx + 1, mode })}
                />
                <Action
                  title="Shuffle Random"
                  icon={Icon.Shuffle}
                  shortcut={{ modifiers: ['cmd'], key: 'r' }}
                  onAction={shuffleRandom}
                />
                <Action
                  title="Quick Save Query to Inbox"
                  icon={Icon.Tray}
                  shortcut={{ modifiers: ['cmd'], key: 'i' }}
                  onAction={() => quickSaveInbox(item.text)}
                />
                <Action.Push
                  title="Add New Candidate to Inbox…"
                  icon={Icon.Plus}
                  shortcut={{ modifiers: ['cmd', 'shift'], key: 'i' }}
                  target={<InboxForm initialQuery={searchText} inboxPath={inboxPath} />}
                />
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
      <List.EmptyView
        title={isLoading ? 'Searching…' : 'No matching kaomoji'}
        description={searchText.trim() ? `Press ⌘I to log "${searchText.trim()}" to inbox.jsonl` : 'Type any mood or press ⌘R for random'}
        actions={
          <ActionPanel>
            {searchText.trim() ? (
              <Action
                title="Save Query to Inbox"
                icon={Icon.Tray}
                shortcut={{ modifiers: ['cmd'], key: 'i' }}
                onAction={() => quickSaveInbox()}
              />
            ) : null}
            <Action.Push
              title="Add New Candidate to Inbox…"
              icon={Icon.Plus}
              shortcut={{ modifiers: ['cmd', 'shift'], key: 'i' }}
              target={<InboxForm initialQuery={searchText} inboxPath={inboxPath} />}
            />
            <Action title="Shuffle Random" icon={Icon.Shuffle} shortcut={{ modifiers: ['cmd'], key: 'r' }} onAction={shuffleRandom} />
          </ActionPanel>
        }
      />
    </List>
  );
}
