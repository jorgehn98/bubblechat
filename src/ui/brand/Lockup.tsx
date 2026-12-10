import { cx } from "../cx";
import styles from "./brand.module.css";
import { Mark } from "./Mark";
import { parseImageUrl } from "./url";

/** The product name whose "C" carries the accent (DESIGN.md §14 and §16). */
const PRODUCT_NAME = "BubbleChat";

type LockupProps = {
  /** Instance name. Only the exact product name gets the accented "C". */
  name: string;
  /**
   * White-label logo; replaces the mark. Decorative: the name is next to it.
   * Only a same-origin path or an https URL; anything else shows the default mark.
   */
  logoUrl?: string;
  markSize?: number;
  className?: string;
};

/** Mark + wordmark. A white-label name renders plain, without accent. */
export function Lockup({ name, logoUrl, markSize = 28, className }: LockupProps) {
  const logo = parseImageUrl(logoUrl);
  return (
    <span className={cx(styles.lockup, className)}>
      {logo !== null ? (
        // A plain img: instance logos are arbitrary admin-provided files, not build assets.
        // oxlint-disable-next-line nextjs/no-img-element
        <img className={styles.logo} src={logo} alt="" width={markSize} height={markSize} />
      ) : (
        <Mark size={markSize} />
      )}
      <Wordmark name={name} />
    </span>
  );
}

function Wordmark({ name }: { name: string }) {
  if (name !== PRODUCT_NAME) {
    return (
      <span className={styles.wordmark} data-bc-collapsible="">
        {name}
      </span>
    );
  }
  // The split spans would be read letter by letter by some screen readers.
  return (
    <span className={styles.wordmark} data-bc-collapsible="">
      <span aria-hidden="true">
        Bubble<span className={styles.accent}>C</span>hat
      </span>
      <span className="bc-sr-only">{PRODUCT_NAME}</span>
    </span>
  );
}
