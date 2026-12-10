import styles from "./person.module.css";

type PersonProps = { name: string; role: string; initial?: string };

/** Avatar initial + name + role, as in the sidebar. */
export function Person({ name, role, initial }: PersonProps) {
  return (
    <span className={styles.person}>
      <span className={styles.avatar} aria-hidden="true">
        {initial ?? name.charAt(0)}
      </span>
      <span className={styles.who} data-bc-collapsible="">
        <b>{name}</b>
        <span>{role}</span>
      </span>
    </span>
  );
}
