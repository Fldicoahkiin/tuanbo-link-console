import { Search, X } from 'lucide-react';
import { IconButton, TextInput } from '../ui';

export function AssetSearch({ label, placeholder = label, query, setQuery }: { label: string; placeholder?: string; query: string; setQuery: (value: string) => void }) {
  return <div className="asset-query">
    <Search aria-hidden="true" />
    <TextInput aria-label={label} value={query} onChange={event => setQuery(event.currentTarget.value)}
      placeholder={placeholder} onKeyDown={event => { if (event.key === 'Escape') setQuery(''); }} />
    {query && <IconButton size="sm" label="清空搜索" icon={X} onClick={() => setQuery('')} />}
  </div>;
}
