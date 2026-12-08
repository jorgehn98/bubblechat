import type { ButtonHTMLAttributes, Ref } from "react";

import { cx } from "../cx";
import { Icon } from "../icons/Icon";
import type { IconName } from "../icons/Icon";
import styles from "./icon-button.module.css";

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> & {
  icon: IconName;
  /** Required: the button has no visible text. */
  label: string;
  iconSize?: "sm" | "md";
  ref?: Ref<HTMLButtonElement>;
};

/** Icon-only button; on phones it grows to the touch target. */
export function IconButton({ icon, label, iconSize = "md", className, type = "button", ...rest }: IconButtonProps) {
  return (
    <button {...rest} type={type} aria-label={label} className={cx(styles.iconButton, className)}>
      <Icon name={icon} size={iconSize} />
    </button>
  );
}
