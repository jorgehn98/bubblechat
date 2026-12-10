/** A Railway project or service as the admin sees it when choosing what a client is billed for. */
export type LinkOwner = {
  clientName: string;
  /** The client of this page: its links are checked and can be changed. */
  own: boolean;
};

export type RailwayProjectOption = {
  id: string;
  /** Already says so when the project is deleted in Railway; the same for a service's name. */
  name: string;
  /** The whole project is linked to this client. */
  link: LinkOwner | null;
  services: Array<{ id: string; name: string; link: LinkOwner | null }>;
};

export type LinkAvailability = {
  checked: boolean;
  disabled: boolean;
  /** The other clients that hold it, for the reason shown beside a disabled box. */
  heldBy: string[];
};

export type ProjectAvailability = {
  project: LinkAvailability;
  services: LinkAvailability[];
};

const unique = (names: string[]) => [...new Set(names)];

/**
 * What the admin may tick for one project (stage-04 §3.3): a project linked whole to another client
 * locks all its services; a service linked to another client locks only itself and keeps the whole
 * project from being taken, because nothing is billed twice.
 */
export function projectAvailability(option: RailwayProjectOption): ProjectAvailability {
  const wholeElsewhere = option.link !== null && !option.link.own ? option.link.clientName : null;
  const servicesElsewhere = unique(option.services.flatMap((s) => (s.link !== null && !s.link.own ? [s.link.clientName] : [])));

  return {
    project: {
      checked: option.link?.own === true,
      disabled: wholeElsewhere !== null || servicesElsewhere.length > 0,
      heldBy: wholeElsewhere !== null ? [wholeElsewhere] : servicesElsewhere,
    },
    services: option.services.map((s) => {
      const elsewhere = s.link !== null && !s.link.own ? s.link.clientName : wholeElsewhere;
      return { checked: s.link?.own === true, disabled: elsewhere !== null, heldBy: elsewhere === null ? [] : [elsewhere] };
    }),
  };
}

/** A client price left empty means "use the instance default": the help says which value that is. */
export function pricingUsesDefault(value: string): boolean {
  return value.trim() === "";
}

/** The month before while it is not closed, so that what the forms save reaches it too. */
export type UnclosedMonth = {
  /** As people read it. */
  month: string;
  /** Railway does not cover it whole: it will not close by itself. */
  uncovered: boolean;
};
