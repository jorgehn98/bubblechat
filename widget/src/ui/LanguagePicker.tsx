import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { languageName, type Messages } from "../i18n/messages";
import { Icon } from "./icons";

type Props = {
  /** The bot's languages, the default first. */
  languages: string[];
  current: string;
  t: Messages;
  onPick: (language: string) => void;
};

/**
 * Menu button with one radio item per language, each named in its own language. Arrows, Home and
 * End move through the items; Enter or Space picks one; Escape closes and gives the focus back to the
 * button; Tab, a click outside or the focus leaving close it.
 */
export function LanguagePicker({ languages, current, t, onPick }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const items = () => [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]") ?? [])];

  useLayoutEffect(() => {
    if (open) (items().find((item) => item.getAttribute("aria-checked") === "true") ?? items()[0])?.focus();
  }, [open]);

  useEffect(() => {
    const root = rootRef.current;
    if (!open || !root) return;
    // Seen from the page, a click inside the shadow root comes from the host: the path tells inside from outside.
    const onPointerDown = (event: PointerEvent) => {
      if (!event.composedPath().includes(root)) setOpen(false);
    };
    root.ownerDocument.addEventListener("pointerdown", onPointerDown);
    return () => root.ownerDocument.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onMenuKeyDown = (event: KeyboardEvent) => {
    const list = items();
    const index = list.indexOf(event.target as HTMLButtonElement);
    const move = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: list.length - 1 }[event.key];
    if (move !== undefined) {
      event.preventDefault();
      list[(move + list.length) % list.length]?.focus();
    } else if (event.key === "Escape") {
      // Closes only the menu: neither the widget's root nor a modal dialog may take it as their own.
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div
      ref={rootRef}
      class="w-lang"
      onFocusOut={(event) => {
        const next = event.relatedTarget as Node | null;
        if (next && !rootRef.current?.contains(next)) setOpen(false);
      }}
    >
      <button
        ref={buttonRef}
        class="w-lang-button"
        type="button"
        aria-label={t.changeLanguage}
        title={t.changeLanguage}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? "bc-languages" : undefined}
        onClick={(event) => {
          // Safari does not focus a clicked button, and Escape must come back to it.
          event.currentTarget.focus();
          setOpen(!open);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        <Icon name="globe" />
      </button>
      {open && (
        <div
          ref={menuRef}
          id="bc-languages"
          class="w-lang-menu"
          role="menu"
          aria-label={t.changeLanguage}
          // The focus lives on the items; the menu itself is never in the Tab order.
          tabIndex={-1}
          onKeyDown={onMenuKeyDown}
        >
          {languages.map((language) => (
            <button
              key={language}
              type="button"
              role="menuitemradio"
              aria-checked={language === current}
              lang={language}
              tabIndex={-1}
              onClick={() => {
                close();
                if (language !== current) onPick(language);
              }}
            >
              {languageName(language)}
              {language === current && <Icon name="check" small />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
