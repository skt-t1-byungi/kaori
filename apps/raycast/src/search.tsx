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
  appendInboxEntry,
  fetchSearch,
  reportCopy,
  resolveApiUrl,
  type InboxEntry,
  type SearchPayload,
} from './client';

const cache = new Cache({ namespace: 'kaori' });

function saveInbox(inboxPath: string | undefined, entry: InboxEntry): boolean {
  try {
    const file = appendInboxEntry(inboxPath, entry);
    void showToast({ style: Toast.Style.Success, title: 'Saved to kaori inbox', message: file });
    return true;
  } catch (err) {
    void showToast({
      style: Toast.Style.Failure,
      title: 'Could not save to inbox',
      message: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

function InboxForm({ initialQuery, inboxPath }: { initialQuery: string; inboxPath?: string }) {
  const { pop } = useNavigation();
  const handleSubmit = (entry: InboxEntry) => {
    if (saveInbox(inboxPath, entry)) pop();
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
      <Form.TextField id="text" title="Kaomoji" placeholder="(=´ω`*=)♥ (optional)" />
      <Form.TextField id="query" title="Query / Mood" placeholder="e.g. 겉으론 웃는데 속으론 빡침" defaultValue={initialQuery} />
      <Form.TextField id="note" title="Note" placeholder="Optional context for pnpm review" />
    </Form>
  );
}

export default function SearchKaomojiCommand() {
  const prefs = getPreferenceValues<Preferences.Search>();
  const baseUrl = resolveApiUrl(prefs.apiUrl);
  const lang = prefs.lang ?? 'auto';
  const { inboxPath } = prefs;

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
    saveInbox(inboxPath, { query: searchText.trim() || 'bookmark', text });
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
        description={searchText.trim() ? `Press ⌘I to log "${searchText.trim()}" to the inbox` : 'Type any mood, slang, or situation'}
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
