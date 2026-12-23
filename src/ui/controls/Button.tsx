import Link from "next/link";
import { useId } from "react";
import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";

import { cx } from "../cx";
import { Spinner } from "../feedback/Spinner";
import { Icon } from "../icons/Icon";
import type { IconName } from "../icons/Icon";
import styles from "./button.module.css";

type Common = {
  /** primary: one per screen. ink: a link-styled action in text colour. */
  variant?: "primary" | "secondary" | "danger" | "ink";
  size?: "md" | "sm";
  icon?: IconName;
  iconEnd?: IconName;
  children: ReactNode;
  className?: string;
};

type ButtonAsLink = Common & {
  href: string;
  /** Loads the page whole instead of navigating in the client: for one whose security policy is not this page's. */
  reload?: boolean;
};

type ButtonAsButton = Common &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "className"> & {
    href?: undefined;
    ref?: Ref<HTMLButtonElement>;
    /** Shows the spinner and `loadingLabel` in place of the label, without changing the width. Only from a client component. */
    loading?: boolean;
    loadingLabel?: ReactNode;
    /**
     * Why it is disabled. The button stays focusable (`aria-disabled`) so the
     * reason, linked with `aria-describedby`, is announced.
     */
    disabledReason?: ReactNode;
  };

export type ButtonProps = ButtonAsLink | ButtonAsButton;

export function Button(props: ButtonProps) {
  const reasonId = useId();
  const { variant = "secondary", size = "md", icon, iconEnd, children, className } = props;
  const classes = cx(styles.button, styles[variant], size === "sm" && styles.sm, className);
  const face = (
    <>
      {icon && <Icon name={icon} size="sm" />}
      {children}
      {iconEnd && <Icon name={iconEnd} size="sm" />}
    </>
  );

  if (props.href !== undefined) {
    if (props.reload) {
      return (
        <a href={props.href} className={classes}>
          {face}
        </a>
      );
    }
    return (
      <Link href={props.href} className={classes}>
        {face}
      </Link>
    );
  }

  const {
    variant: _variant,
    size: _size,
    icon: _icon,
    iconEnd: _iconEnd,
    children: _children,
    className: _className,
    href: _href,
    loading = false,
    loadingLabel,
    disabled = false,
    disabledReason,
    type = "button",
    onClick,
    ...rest
  } = props;
  const explained = disabled && disabledReason !== undefined;
  const describedBy = cx(rest["aria-describedby"], explained && reasonId) || undefined;

  return (
    <>
      <button
        {...rest}
        // While loading, a submit button stays one and its click is cancelled: without it, the browser would send a form
        // of a single text field on Enter all the same.
        type={explained ? "button" : type}
        className={classes}
        disabled={disabled && !explained}
        aria-disabled={explained || loading || undefined}
        aria-busy={loading || undefined}
        aria-describedby={describedBy}
        onClick={loading ? (event) => event.preventDefault() : explained ? undefined : onClick}
      >
        {loading || loadingLabel !== undefined ? (
          <span className={styles.stack}>
            <span className={styles.face} data-hidden={loading || undefined}>
              {face}
            </span>
            <span className={styles.face} data-hidden={!loading || undefined}>
              <Spinner />
              {loadingLabel ?? children}
            </span>
          </span>
        ) : (
          face
        )}
      </button>
      {/* The change of label is not announced by itself. Outside the button, so it stays out of its name, and
          there before loading starts, which is what makes a screen reader announce it. */}
      {(props.loading !== undefined || loadingLabel !== undefined) && (
        // A plain polite live region; <output> would imply a calculation result.
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
        <span role="status" className="bc-sr-only">
          {loading ? (loadingLabel ?? children) : null}
        </span>
      )}
      {explained && (
        <span id={reasonId} className={styles.reason}>
          {disabledReason}
        </span>
      )}
    </>
  );
}
