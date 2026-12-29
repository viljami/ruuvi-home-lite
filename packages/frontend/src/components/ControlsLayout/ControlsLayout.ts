import "./ControlsLayout.css";

// Where the metric chips and the Clear button go to the footer: phones, and
// tablets held upright. A phone held sideways has no height to spare for a
// footer, and wider screens have room in the header.
export const FOOTER_QUERY =
  "(max-width: 599px), (max-width: 991px) and (orientation: portrait)";

export interface ControlsLayoutParts {
  chips: HTMLElement;
  clear: HTMLElement;
  headerButtons: HTMLElement;
  footer: HTMLElement;
}

// Moves the chart's controls between the header and the footer as the
// screen changes.
export class ControlsLayout {
  constructor(
    private readonly parts: ControlsLayoutParts,
    query: MediaQueryList = window.matchMedia(FOOTER_QUERY),
  ) {
    query.addEventListener("change", () => this.apply(query.matches));
    this.apply(query.matches);
  }

  private apply(useFooter: boolean): void {
    const { chips, clear, headerButtons, footer } = this.parts;
    footer.hidden = !useFooter;
    if (useFooter) {
      footer.append(clear, chips);
    } else {
      headerButtons.before(chips);
      headerButtons.append(clear);
    }
  }
}
