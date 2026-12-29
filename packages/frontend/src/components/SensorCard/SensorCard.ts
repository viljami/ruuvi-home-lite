import type { SensorReadingWithAge } from "../../types/index.js";
import { TimeFormatter } from "../../utils/TimeFormatter.js";
import { airSummary } from "../../utils/AirQuality.js";
import { oneDecimal } from "../../utils/Format.js";
import "./SensorCard.css";

// Older than this, a card is dimmed as offline.
const OFFLINE_SECONDS = 300;

export interface SensorCardConfig {
  // `receivedAt` (epoch ms): when the page got the reading. Its age counts on
  // from there, so a sensor that falls silent does not look fresh.
  reading: SensorReadingWithAge & { receivedAt?: number };
  sensorIndex: number;
  colors: string[];
  sensorNames: Map<string, string>;
  isAdmin: boolean;
  isActive?: boolean;
  onHover: (sensorMac: string | null) => void;
  onEditName: (sensorMac: string) => void;
  onClick?: (sensorMac: string) => void;
  // Opens the sensor's own page; the card then shows a button for it.
  onOpen?: (sensorMac: string) => void;
  // What is wrong with the sensor, in words; a dot shows when not empty.
  problems?: string[];
}

// True on devices with a mouse or trackpad. Environments without
// matchMedia (tests) count as hover-capable.
function canHover(): boolean {
  return (
    typeof window.matchMedia !== "function" ||
    window.matchMedia("(hover: hover)").matches
  );
}

export class SensorCard extends HTMLElement {
  private config: SensorCardConfig;

  // DOM element references
  private leftContainer: HTMLDivElement | null = null;
  private tempElement: HTMLDivElement | null = null;
  private humidityElement: HTMLDivElement | null = null;
  private airElement: HTMLDivElement | null = null;
  private macElement: HTMLDivElement | null = null;
  private ageElement: HTMLDivElement | null = null;

  constructor(config: SensorCardConfig) {
    super();
    this.config = config;
    this.render();
    this.setupEventListeners();
  }

  static get observedAttributes() {
    return ["data-sensor-mac"];
  }

  get sensorColor(): string {
    return (
      this.config.colors[this.config.sensorIndex % this.config.colors.length] ||
      "#4a9eff"
    );
  }

  get displayName(): string {
    const customName =
      this.config.sensorNames.get(
        this.config.reading.sensorMac.toLowerCase(),
      ) ||
      this.config.sensorNames.get(this.config.reading.sensorMac.toUpperCase());
    return customName || this.config.reading.sensorMac.slice(-8).toUpperCase();
  }

  private get ageSeconds(): number {
    const { secondsAgo, timestamp, receivedAt } = this.config.reading;
    if (secondsAgo === undefined) {
      return Math.floor(Date.now() / 1000) - timestamp;
    }
    const sinceReceived =
      receivedAt === undefined ? 0 : (Date.now() - receivedAt) / 1000;
    return secondsAgo + Math.max(sinceReceived, 0);
  }

  get isOffline(): boolean {
    return this.ageSeconds > OFFLINE_SECONDS;
  }

  // Brings the age up to date without new data; safe while hovered.
  refreshAge(): void {
    if (this.ageElement) {
      this.ageElement.textContent = TimeFormatter.formatAge(this.ageSeconds);
      this.ageElement.title = `Measured ${new Date(
        this.config.reading.timestamp * 1000,
      ).toLocaleString()}`;
    }
    this.classList.toggle("sensor-offline", this.isOffline);
  }

  private render(): void {
    // Apply classes for state management
    this.className = `${this.isOffline ? "sensor-offline" : ""} ${this.config.isActive ? "sensor-active" : ""}`;
    this.style.setProperty("--sensor-color", this.sensorColor);
    this.style.cursor = "pointer";
    // Prevent iOS default gray touch highlight
    this.style.setProperty("-webkit-tap-highlight-color", "transparent");
    this.setAttribute("data-sensor-mac", this.config.reading.sensorMac);

    const shouldShowHumidity = this.config.reading.humidity !== null;

    // Check if we need to create the DOM structure or just update it
    if (!this.leftContainer) {
      // First render - create the DOM structure
      this.innerHTML = ""; // Clear any existing content

      this.leftContainer = document.createElement("div");
      this.leftContainer.className = "sensor-left";

      this.tempElement = document.createElement("div");
      this.tempElement.className = "sensor-temp";
      this.leftContainer.appendChild(this.tempElement);

      if (shouldShowHumidity) {
        this.humidityElement = document.createElement("div");
        this.humidityElement.className = "sensor-humidity";
        this.leftContainer.appendChild(this.humidityElement);
      }

      this.macElement = document.createElement("div");
      this.macElement.className = "sensor-mac";
      this.leftContainer.appendChild(this.macElement);

      this.ageElement = document.createElement("div");
      this.ageElement.className = "sensor-age";
      this.leftContainer.appendChild(this.ageElement);

      this.appendChild(this.leftContainer);
      if (this.config.onOpen) {
        this.appendChild(this.openButton());
      }

      // Set up admin event handler if needed
      if (this.config.isAdmin && this.macElement) {
        this.macElement.addEventListener("click", this.handleMacClick);
        this.macElement.style.cursor = "pointer";
        this.macElement.style.textDecoration = "underline";
      }
    } else {
      // Update existing elements

      // Handle humidity element (may need to add/remove)
      if (shouldShowHumidity && !this.humidityElement && this.leftContainer) {
        this.humidityElement = document.createElement("div");
        this.humidityElement.className = "sensor-humidity";
        // Insert after temperature element
        if (this.tempElement && this.tempElement.nextSibling) {
          this.leftContainer.insertBefore(
            this.humidityElement,
            this.tempElement.nextSibling,
          );
        } else {
          this.leftContainer.appendChild(this.humidityElement);
        }
      } else if (!shouldShowHumidity && this.humidityElement) {
        this.humidityElement.remove();
        this.humidityElement = null;
      }

      // Update admin-specific attributes for the MAC element
      if (this.macElement) {
        if (this.config.isAdmin) {
          this.macElement.style.cursor = "pointer";
          this.macElement.style.textDecoration = "underline";
          // Add click handler if not already added
          if (!this.macElement.onclick) {
            this.macElement.addEventListener("click", this.handleMacClick);
          }
        } else {
          this.macElement.style.cursor = "";
          this.macElement.style.textDecoration = "";
          this.macElement.removeEventListener("click", this.handleMacClick);
        }
      }
    }

    // Update the content of each element
    if (this.tempElement) {
      this.tempElement.textContent = `${oneDecimal(this.config.reading.temperature)}°C`;
    }

    if (this.humidityElement && shouldShowHumidity) {
      this.humidityElement.textContent = `${oneDecimal(this.config.reading.humidity!)}%`;
    }

    if (this.macElement) {
      this.macElement.textContent = this.displayName;
    }

    this.refreshAge();

    this.renderAir();
    this.renderProblems();
  }

  // A Ruuvi Air's CO2 and PM2.5, before the name; nothing for a RuuviTag.
  private renderAir(): void {
    const air = airSummary(this.config.reading);
    if (!air) {
      this.airElement?.remove();
      this.airElement = null;
      return;
    }
    if (!this.airElement && this.leftContainer) {
      this.airElement = document.createElement("div");
      this.airElement.className = "sensor-air";
      this.leftContainer.insertBefore(this.airElement, this.macElement);
    }
    if (this.airElement) {
      this.airElement.textContent = air.text;
      this.airElement.title = air.title;
      if (air.co2Level) {
        this.airElement.dataset.co2 = air.co2Level;
      } else {
        delete this.airElement.dataset.co2;
      }
    }
  }

  // A quiet card stays quiet: the dot is only there when something is wrong.
  private renderProblems(): void {
    const problems = this.config.problems ?? [];
    let dot = this.querySelector<HTMLElement>(".sensor-problem");
    if (problems.length === 0) {
      dot?.remove();
      return;
    }
    if (!dot && this.leftContainer) {
      dot = document.createElement("span");
      dot.className = "sensor-problem";
      dot.setAttribute("role", "img");
      this.leftContainer.insertBefore(dot, this.macElement);
    }
    if (dot) {
      dot.title = problems.join("\n");
      dot.setAttribute("aria-label", problems.join(". "));
    }
  }

  private openButton(): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "sensor-open";
    button.textContent = "›";
    button.setAttribute("aria-label", `Details of ${this.displayName}`);
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      this.config.onOpen?.(this.config.reading.sensorMac);
    });
    return button;
  }

  private handleClick = (e: MouseEvent): void => {
    // Prevent accidental double-firing on iOS/Safari
    if (e.detail > 1) {
      e.preventDefault();
      return;
    }

    this.config.onClick?.(this.config.reading.sensorMac);
  };

  private handleMacClick = (e: MouseEvent): void => {
    e.stopPropagation();
    this.config.onEditName(this.config.reading.sensorMac);
  };

  // Hovering a card highlights its line in the chart. Touch screens report
  // no hover capability, so a tap never leaves a line stuck highlighted.
  private handleMouseEnter = (): void => {
    if (canHover()) {
      this.config.onHover(this.config.reading.sensorMac);
    }
  };

  private handleMouseLeave = (): void => {
    if (canHover()) {
      this.config.onHover(null);
    }
  };

  private setupEventListeners(): void {
    // Click handler for toggling the sensor in the chart
    if (this.config.onClick) {
      this.addEventListener("click", this.handleClick);
    }

    this.addEventListener("mouseenter", this.handleMouseEnter);
    this.addEventListener("mouseleave", this.handleMouseLeave);

    // Admin click handler for name editing is now added in the render method
    // when the macElement is created
  }

  update(newConfig: Partial<SensorCardConfig>): void {
    // If card is being hovered, schedule update for later
    if (this.matches(":hover")) {
      return;
    }

    this.config = { ...this.config, ...newConfig };

    // Check if significant data has changed
    const currentTemp = this.tempElement?.textContent;
    const newTemp = `${oneDecimal(this.config.reading.temperature)}°C`;
    const currentHumidity = this.humidityElement?.textContent ?? null;
    const humidity = this.config.reading.humidity;
    const newHumidity =
      typeof humidity === "number" ? `${oneDecimal(humidity)}%` : null;
    const currentAge = this.ageElement?.textContent;
    const newAge = TimeFormatter.formatAge(this.ageSeconds);
    const wasActive = this.classList.contains("sensor-active");
    const currentAir = this.airElement?.textContent ?? null;
    const newAir = airSummary(this.config.reading)?.text ?? null;

    const shownProblems =
      this.querySelector<HTMLElement>(".sensor-problem")?.title ?? "";

    // Only update if there are meaningful changes
    if (
      shownProblems === (this.config.problems ?? []).join("\n") &&
      currentTemp === newTemp &&
      currentHumidity === newHumidity &&
      currentAir === newAir &&
      currentAge === newAge &&
      this.classList.contains("sensor-offline") === this.isOffline &&
      wasActive === !!this.config.isActive
    ) {
      return;
    }

    this.render();
  }

  connectedCallback(): void {
    // Component added to DOM
  }

  setActive(isActive: boolean): void {
    if (this.config.isActive !== isActive) {
      this.config.isActive = isActive;
      this.classList.toggle("sensor-active", isActive);
    }
  }

  disconnectedCallback(): void {
    this.removeEventListener("click", this.handleClick);
    this.removeEventListener("mouseenter", this.handleMouseEnter);
    this.removeEventListener("mouseleave", this.handleMouseLeave);

    // Clean up the MAC element click handler if it exists
    if (this.macElement) {
      this.macElement.removeEventListener("click", this.handleMacClick);
    }

    // Clear element references
    this.leftContainer = null;
    this.tempElement = null;
    this.humidityElement = null;
    this.airElement = null;
    this.macElement = null;
    this.ageElement = null;
  }

  /**
   * Add attribute change handler for better component reactivity
   */
  attributeChangedCallback(name: string, oldValue: string, newValue: string) {
    if (name === "data-sensor-mac" && oldValue !== newValue) {
      this.render();
    }
  }
}

// Register the custom element
customElements.define("sensor-card", SensorCard);
