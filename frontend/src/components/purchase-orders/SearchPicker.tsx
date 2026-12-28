import { useCallback, useEffect, useRef, useState } from 'react';

// IMS-20: one searchable picker, used for the supplier and for the product of every line
// (PurchaseOrderPage and PurchaseOrderLinesEditor). The caller decides what is searched through `search`

export interface PickerOption {
  id: number;
  label: string; // shown in the field once chosen
  detail?: string; // second line in the list, like a SKU or a phone number
}

interface SearchPickerProps {
  id: string;
  label: string;
  value: PickerOption | null;
  onChange: (option: PickerOption) => void;
  search: (term: string) => Promise<PickerOption[]>;
  error?: string;
  disabled?: boolean;
  placeholder?: string;
}

const SEARCH_DELAY_MS = 300;

export function SearchPicker({
  id,
  label,
  value,
  onChange,
  search,
  error,
  disabled = false,
  placeholder = 'Type to search',
}: SearchPickerProps) {
  const [query, setQuery] = useState(value?.label ?? '');
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<PickerOption[]>([]);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [searched, setSearched] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef(0); // number of the newest search; older answers are ignored

  // The field always shows the chosen value, also when the page sets it (for example a loaded order)
  useEffect(() => {
    setQuery(value?.label ?? '');
  }, [value]);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      latest.current += 1;
    },
    [],
  );

  const runSearch = useCallback(
    (term: string) => {
      const mine = ++latest.current;
      setState('loading');
      search(term.trim())
        .then((result) => {
          if (mine !== latest.current) return;
          setOptions(result);
          setSearched(true);
          setState('idle');
          setHighlight(result.length > 0 ? 0 : -1);
        })
        .catch(() => {
          if (mine !== latest.current) return;
          setOptions([]);
          setState('error');
        });
    },
    [search],
  );

  const close = () => {
    window.clearTimeout(timer.current);
    latest.current += 1; // a late answer must not reopen or change the list
    setOpen(false);
    setState('idle');
  };

  // Opens the list with the first options. Used by a click and by the Down arrow key, not by focus alone:
  // after a failed Save the page moves the cursor here, and a list on top would hide the error message
  const openList = () => {
    if (disabled || open) return;
    setOpen(true);
    window.clearTimeout(timer.current);
    // the chosen name is not a search text: list everything then, otherwise search what was typed
    runSearch(value && query === value.label ? '' : query);
  };

  const choose = (option: PickerOption) => {
    onChange(option);
    setQuery(option.label);
    close();
  };

  const listId = `${id}-listbox`;
  const errorId = `${id}-error`;
  const showList = open && options.length > 0;
  const note =
    state === 'loading'
      ? 'Searching…'
      : state === 'error'
        ? 'Could not search. Try again.'
        : open && searched && options.length === 0
          ? 'No results'
          : null;

  return (
    <div className="relative space-y-1">
      <label htmlFor={id} className="text-sm font-semibold text-zinc-800">
        {label}
      </label>
      <input
        id={id}
        type="text"
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && highlight >= 0 ? `${id}-option-${highlight}` : undefined}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        autoComplete="off"
        maxLength={120}
        disabled={disabled}
        placeholder={placeholder}
        value={query}
        onClick={openList}
        onChange={(event) => {
          const text = event.target.value;
          setQuery(text);
          setOpen(true);
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => runSearch(text), SEARCH_DELAY_MS);
        }}
        onBlur={() => {
          close();
          setQuery(value?.label ?? ''); // text that was typed but not picked does not stay
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            close();
          } else if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            openList();
          } else if (event.key === 'ArrowDown' && showList) {
            event.preventDefault();
            setHighlight((index) => Math.min(index + 1, options.length - 1));
          } else if (event.key === 'ArrowUp' && showList) {
            event.preventDefault();
            setHighlight((index) => Math.max(index - 1, 0));
          } else if (event.key === 'Enter' && showList && highlight >= 0) {
            event.preventDefault();
            choose(options[highlight]);
          }
        }}
        className="w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-800 disabled:bg-zinc-100 disabled:text-zinc-500"
      />
      {showList && (
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-zinc-200 bg-white py-1 shadow-lg"
        >
          {options.map((option, index) => (
            <li
              key={option.id}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={index === highlight}
              // mouse down, not click: the field must not lose focus before the choice is made
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
              onMouseEnter={() => setHighlight(index)}
              className={`cursor-pointer px-3 py-2 text-sm ${
                index === highlight ? 'bg-zinc-100' : ''
              }`}
            >
              <span className="font-medium text-zinc-900">{option.label}</span>
              {option.detail && <span className="ml-2 text-xs text-zinc-500">{option.detail}</span>}
            </li>
          ))}
        </ul>
      )}
      {note && (
        <p role="status" className="text-xs text-zinc-500">
          {note}
        </p>
      )}
      {error && (
        <p id={errorId} role="alert" className="text-xs text-rose-700">
          {error}
        </p>
      )}
    </div>
  );
}
