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
import { useEffect, useState } from 'react';
import {
  DEBOUNCE_MS,
  DEFAULT_INBOX_PATH,
  appendInboxEntry,
  fetchSearch,
  reportCopy,
  resolveApiUrl,
  type SearchPayload,
} from './client';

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
  const prefs = getPreferenceValues<Preferences.Search>();
  const baseUrl = resolveApiUrl(prefs.apiUrl);
  const lang = prefs.lang ?? 'auto';
  const inboxPath = prefs.inboxPath?.trim() || DEFAULT_INBOX_PATH;

  const [searchText, setSearchText] = useState('');
  const [result, setResult] = useState<SearchPayload>();
  const { items = [], mode = 'default', fromCache } = result ?? {};
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setIsLoading(true);
    const timer = setTimeout(async () => {
      try {
        const response = await fetchSearch({ baseUrl, rawQuery: searchText, lang, cache, signal });
        if (!signal.aborted) setResult(response);
      } catch (err) {
        if (!signal.aborted) {
          void showToast({
            style: Toast.Style.Failure,
            title: 'Kaori search failed',
            message: err instanceof Error ? err.message : String(err),
          });
        }
      } finally {
        if (!signal.aborted) setIsLoading(false);
      }
    }, searchText.trim() ? DEBOUNCE_MS : 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [baseUrl, lang, searchText]);

  function quickSaveInbox(text?: string) {
    const query = searchText.trim();
    try {
      appendInboxEntry(inboxPath, { query: query || 'bookmark', text });
      void showToast({ style: Toast.Style.Success, title: 'Saved to inbox.jsonl', message: query || text });
    } catch (err) {
      void showToast({
        style: Toast.Style.Failure,
        title: 'Could not save to inbox',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const addToInbox = (
    <Action.Push
      title="Add New Candidate to Inbox…"
      icon={Icon.Plus}
      shortcut={{ modifiers: ['cmd', 'shift'], key: 'i' }}
      target={<InboxForm initialQuery={searchText} inboxPath={inboxPath} />}
    />
  );
  const sectionTitle =
    mode === 'default'
      ? 'Curated'
      : mode === 'lexical-fallback'
        ? 'Lexical Fallback'
        : fromCache
          ? 'Semantic (Cached 24h)'
          : 'Semantic';

  return (
    <List
      filtering={false}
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
                  title="Quick Save Query to Inbox"
                  icon={Icon.Tray}
                  shortcut={{ modifiers: ['cmd'], key: 'i' }}
                  onAction={() => quickSaveInbox(item.text)}
                />
                {addToInbox}
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
      <List.EmptyView
        title={isLoading ? 'Searching…' : 'No matching kaomoji'}
        description={searchText.trim() ? `Press ⌘I to log "${searchText.trim()}" to inbox.jsonl` : 'Type any mood, slang, or situation'}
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
            {addToInbox}
          </ActionPanel>
        }
      />
    </List>
  );
}
