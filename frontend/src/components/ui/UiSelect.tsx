import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** Event sintetis agar kompatibel dengan handler `onChange={(e) => e.target.value}` milik <select>. */
export interface UiSelectChangeEvent {
  target: { value: string; name?: string };
  currentTarget: { value: string; name?: string };
}

interface OptionItem {
  value: string;
  label: ReactNode;
  text: string;
  disabled: boolean;
}

export interface UiSelectProps {
  value?: string | number | null;
  onChange?: (e: UiSelectChangeEvent) => void;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  disabled?: boolean;
  id?: string;
  name?: string;
  title?: string;
  required?: boolean;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
  /** Sembunyikan ikon chevron bawaan (bila pemanggil sudah menampilkan ikon sendiri). */
  hideChevron?: boolean;
}

function nodeText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement(node)) return nodeText((node.props as { children?: ReactNode }).children);
  return "";
}

function collectOptions(children: ReactNode, out: OptionItem[] = []): OptionItem[] {
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    const el = child as ReactElement<{
      value?: string | number;
      children?: ReactNode;
      disabled?: boolean;
    }>;
    if (el.type === "option") {
      const label = el.props.children;
      const text = nodeText(label);
      out.push({
        value: el.props.value != null ? String(el.props.value) : text,
        label,
        text,
        disabled: Boolean(el.props.disabled),
      });
    } else if (el.props.children) {
      // Fragment / wrapper lain
      collectOptions(el.props.children, out);
    }
  });
  return out;
}

/**
 * Dropdown kustom pengganti <select> bawaan browser, mengikuti gaya VIKIE.
 * API dibuat kompatibel dengan <select> (children <option>, onChange(e.target.value)).
 */
export function UiSelect({
  value,
  onChange,
  children,
  className,
  style,
  disabled,
  id,
  name,
  title,
  hideChevron,
  ...aria
}: UiSelectProps) {
  const options = useMemo(() => collectOptions(children), [children]);
  const current = value != null ? String(value) : (options[0]?.value ?? "");
  const selected = options.find((o) => o.value === current);

  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ top: number; left: number; width: number; up: boolean } | null>(
    null,
  );
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const typeahead = useRef({ text: "", t: 0 });
  const listId = useId();

  const place = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const estHeight = Math.min(288, options.length * 36 + 12);
    const up = r.bottom + estHeight + 8 > window.innerHeight && r.top > estHeight + 8;
    setPos({
      top: up ? r.top - 6 : r.bottom + 6,
      left: r.left,
      width: r.width,
      up,
    });
  }, [options.length]);

  const openMenu = () => {
    if (disabled) return;
    place();
    setActive(Math.max(0, options.findIndex((o) => o.value === current)));
    setOpen(true);
  };

  const close = (focus = true) => {
    setOpen(false);
    if (focus) triggerRef.current?.focus();
  };

  const choose = (opt: OptionItem) => {
    if (opt.disabled) return;
    if (opt.value !== current) {
      const t = { value: opt.value, name };
      onChange?.({ target: t, currentTarget: t });
    }
    close();
  };

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const onMove = () => place();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || listRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (!open || active < 0) return;
    const item = listRef.current?.children[active] as HTMLElement | undefined;
    item?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const step = (from: number, dir: 1 | -1) => {
    if (!options.length) return from;
    let i = from;
    for (let n = 0; n < options.length; n++) {
      i = (i + dir + options.length) % options.length;
      if (!options[i].disabled) return i;
    }
    return from;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setActive((a) => step(a, 1));
        break;
      case "ArrowUp":
        e.preventDefault();
        setActive((a) => step(a, -1));
        break;
      case "Home":
        e.preventDefault();
        setActive(step(-1, 1));
        break;
      case "End":
        e.preventDefault();
        setActive(step(options.length, -1));
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        if (options[active]) choose(options[active]);
        break;
      case "Escape":
        e.preventDefault();
        close();
        break;
      case "Tab":
        setOpen(false);
        break;
      default:
        if (e.key.length === 1) {
          const now = Date.now();
          const ta = typeahead.current;
          ta.text = now - ta.t > 600 ? e.key.toLowerCase() : ta.text + e.key.toLowerCase();
          ta.t = now;
          const idx = options.findIndex(
            (o) => !o.disabled && o.text.toLowerCase().startsWith(ta.text),
          );
          if (idx >= 0) setActive(idx);
        }
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        id={id}
        name={name}
        title={title}
        disabled={disabled}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        {...aria}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onKeyDown}
        style={style}
        className={cn(
          // Default gaya VIKIE; className pemanggil menimpa ukuran/warna
          "inline-flex items-center justify-between gap-2 rounded-xl border border-line bg-white px-3 py-2 text-left text-sm text-ink outline-none transition hover:border-slate-300 focus-visible:border-navy-900 focus-visible:ring-2 focus-visible:ring-navy-900/10 disabled:cursor-not-allowed disabled:opacity-60",
          className,
          open && "border-navy-900 ring-2 ring-navy-900/10",
        )}
      >
        <span className={cn("min-w-0 flex-1 truncate", !selected && "text-muted")}>
          {selected ? selected.label : "Pilih..."}
        </span>
        {!hideChevron && (
          <ChevronDown
            size={15}
            className={cn("shrink-0 text-muted transition-transform", open && "rotate-180")}
          />
        )}
      </button>

      {open &&
        pos &&
        createPortal(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
            style={{
              position: "fixed",
              left: pos.left,
              top: pos.top,
              minWidth: pos.width,
              transform: pos.up ? "translateY(-100%)" : undefined,
            }}
            className="z-[1000] max-h-72 max-w-[min(28rem,calc(100vw-1rem))] overflow-y-auto rounded-xl border border-line bg-white p-1.5 shadow-xl shadow-navy-900/10"
          >
            {options.map((o, i) => {
              const isSel = o.value === current;
              return (
                <li
                  key={`${o.value}-${i}`}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={isSel}
                  aria-disabled={o.disabled || undefined}
                  onMouseEnter={() => !o.disabled && setActive(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(o)}
                  className={cn(
                    "flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
                    o.disabled
                      ? "cursor-not-allowed text-slate-400"
                      : isSel
                        ? "bg-sky-50 font-semibold text-navy-900"
                        : "text-ink",
                    !o.disabled && i === active && !isSel && "bg-slate-50",
                    !o.disabled && i === active && isSel && "bg-sky-100",
                  )}
                >
                  <span className="whitespace-nowrap">{o.label}</span>
                  {isSel && <Check size={14} className="shrink-0 text-navy-900" />}
                </li>
              );
            })}
          </ul>,
          document.body,
        )}
    </>
  );
}
