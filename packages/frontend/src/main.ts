import "./styles/app.css";
import { WebSocketManager } from "./managers/WebSocketManager.js";
import { ViewportManager } from "./managers/ViewportManager.js";
import {
  SensorCard,
  ChartElement,
  SidebarElement,
} from "./components/index.js";
import { DeviceHelper } from "./utils/device/DeviceHelper.js";
import { AdminButton } from "./components/AdminButton/AdminButton.js";
import { ThemeService } from "./services/ThemeService.js";
import { MetricChips } from "./components/MetricChips/MetricChips.js";
import { TimeRangePicker } from "./components/TimeRangePicker/TimeRangePicker.js";
import { ControlsLayout } from "./components/ControlsLayout/ControlsLayout.js";
import { MetricSelection } from "./components/chart/ChartMetrics.js";

import { AppPages } from "./AppPages.js";

import type {
  ServerMessage,
  SensorReadingWithAge,
  TimeRange,
  SensorDataMessage,
  HistoricalDataMessage,
  LatestReadingsMessage,
  BucketUpdateMessage,
  AdminAuthResultMessage,
  SensorNamesMessage,
} from "./types/index.js";

// How often the cards' ages move on.
const AGE_REFRESH_MS = 15_000;

class RuuviApp {
  private wsManager!: WebSocketManager;
  private sensorCards = new Map<string, SensorCard>();
  private latestReadings = new Map<
    string,
    SensorReadingWithAge & { receivedAt: number }
  >();
  private sensorNames = new Map<string, string>();
  private sensorTags = new Map<string, string[]>();
  private readonly pages = new AppPages({
    names: this.sensorNames,
    tags: this.sensorTags,
    readings: this.latestReadings,
    admin: () => ({ isAdmin: this.isAdmin, token: this.adminToken ?? "" }),
    signIn: (password) => this.wsManager.send({ type: "adminAuth", password }),
    signOut: () => this.logout(),
    send: (message) => this.wsManager.send(message),
  });
  private colors = [
    "#4a9eff", // bright blue
    "#ff6b6b", // coral red
    "#4ecdc4", // cyan green
    "#ff9f40", // bright orange
    "#c7ff6b", // lime yellow
    "#ffeaa7", // light yellow
    "#b48eff", // soft purple / lavender
    "#ff4fa3", // hot pink / magenta
    "#7dff72", // neon green
  ];
  private currentTimeRange: TimeRange = "day";

  private isAdmin = false;
  private adminToken: string | null = null;
  private sidebar: SidebarElement | null = null;
  private chartElement: ChartElement | null = null;
  private readonly metrics = new MetricSelection();
  private metricChips: MetricChips | null = null;
  private timeRangePicker: TimeRangePicker | null = null;
  private viewportManager: ViewportManager;
  private themeService: ThemeService;
  public unsubscribeResize: (() => void) | null = null;
  public unsubscribeTheme: (() => void) | null = null;

  constructor() {
    // Apply device-specific fixes before initializing components
    DeviceHelper.applyAllFixes();

    // Initialize managers
    this.viewportManager = ViewportManager.getInstance();
    this.themeService = ThemeService.getInstance();

    // Get references to custom elements
    this.sidebar = document.getElementById("sensor-sidebar") as SidebarElement;
    console.log(this.sidebar);
    this.chartElement = document.getElementById(
      "chart-container",
    ) as ChartElement;

    // Set up the UI first
    this.setupMetricChips();
    this.setupControls();
    this.setupControlsLayout();
    this.setupCustomElements();
    this.setupPWA();
    this.setupThemeListener();

    // Initialize chart with default state before connecting
    if (this.chartElement) {
      this.chartElement.setStatus("connecting");
    }

    this.pages.start();

    // Then connect to WebSocket and set up viewport listeners
    this.initializeWebSocket();
    this.setupViewportListeners();
    setInterval(
      () => this.sensorCards.forEach((card) => card.refreshAge()),
      AGE_REFRESH_MS,
    );
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") this.refresh();
    });
  }

  private initializeWebSocket(): void {
    this.wsManager = new WebSocketManager({
      maxReconnectAttempts: 10,
      reconnectDelay: 1000,
      onMessage: (message) => this.handleServerMessage(message),
      onStatusChange: (status) => this.updateConnectionStatus(status),
      // On every (re)connect: the range being viewed, not always "day".
      initialRequests: () => [
        { type: "getData", timeRange: this.currentTimeRange },
        { type: "getSensorNames" },
        { type: "getLatestReadings" },
        { type: "getSensorHealth" },
        { type: "getEvents" },
      ],
    });

    // Chart is already initialized in constructor

    this.wsManager.connect();
  }

  private updateConnectionStatus(status: string): void {
    if (this.chartElement) {
      this.chartElement.setStatus(status);
    }
    // Every connect asks for the window again; without one nothing loads.
    this.timeRangePicker?.setLoading(status === "connected");
  }

  private handleServerMessage(message: ServerMessage): void {
    switch (message.type) {
      case "historicalData":
        this.handleHistoricalData(message);
        break;
      case "sensorData":
        this.handleSensorData(message);
        break;
      case "latestReadings":
        this.handleLatestReadings(message);
        break;
      case "bucketUpdate":
        this.handleBucketUpdate(message);
        break;
      case "adminAuthResult":
        this.handleAdminAuthResult(message);
        break;
      case "sensorNames":
        this.handleSensorNames(message);
        break;
      case "sensorHealth":
        this.pages.setHealth(message);
        this.renderLatestReadings();
        break;
      case "airHistory":
        this.pages.setAirHistory(message);
        break;
      case "events":
        this.pages.setEvents(message.data, message.muted);
        this.chartElement?.setEvents(
          message.data.map((event) => ({
            id: event.id,
            sensorMac: event.sensorMac,
            start: event.start,
            end: event.end,
            open: event.status === "open",
          })),
        );
        break;
      case "heating":
        this.pages.setHeating(message.data);
        break;
      case "alertSettings":
        this.pages.setMailSettings(message);
        break;
      case "error":
        if (message.timeRange === this.currentTimeRange) {
          this.timeRangePicker?.setLoading(false);
        }
        this.pages.say(message.message);
        break;
      default:
        console.warn("Unknown message type received:", message);
    }
  }

  private handleHistoricalData(message: HistoricalDataMessage): void {
    // Only log if no data received (potential issue)
    if (message.data.length === 0) {
      console.warn(
        `No historical data received for range: ${message.timeRange}`,
      );
    }

    // A slow answer for a range the user already left is ignored.
    if (this.chartElement && message.timeRange === this.currentTimeRange) {
      this.chartElement.setTimeRange(message.timeRange);
      this.chartElement.updateData(message.data, message.rangeSeconds);
      this.syncMetricChips();
      this.timeRangePicker?.setLoading(false);
    }
  }

  private handleSensorData(message: SensorDataMessage): void {
    const normalizedMac = message.data.sensorMac.toLowerCase();
    const now = Math.floor(Date.now() / 1000);

    this.latestReadings.set(normalizedMac, {
      ...message.data,
      secondsAgo: Math.max(now - message.data.timestamp, 0),
      receivedAt: Date.now(),
    });

    this.updateSensorCard(normalizedMac);

    this.chartElement?.addLiveReading(message.data);
    this.syncMetricChips();
  }

  private handleLatestReadings(message: LatestReadingsMessage): void {
    message.data.forEach((reading) => {
      const mac = reading.sensorMac.toLowerCase();
      this.latestReadings.set(mac, {
        ...reading,
        sensorMac: mac,
        receivedAt: Date.now(),
      });
    });
    this.renderLatestReadings();
    this.pages.refresh();
  }

  private handleBucketUpdate(message: BucketUpdateMessage): void {
    if (message.data.timeRange === this.currentTimeRange) {
      this.chartElement?.upsertBuckets(message.data.buckets);
      this.syncMetricChips();
    }
  }

  // The header's chips choose what the chart draws.
  private setupMetricChips(): void {
    const container = document.getElementById("metric-chips");
    if (!container) return;
    this.metricChips = new MetricChips(container, this.metrics, () =>
      this.chartElement?.setMetrics(this.metrics),
    );
    this.chartElement?.setMetrics(this.metrics);
  }

  // The chips and Clear sit in the header or, on small screens, the footer.
  private setupControlsLayout(): void {
    const chips = document.getElementById("metric-chips");
    const clear = document.getElementById("clear-selection-btn");
    const headerButtons = document.getElementById("header-buttons");
    const footer = document.getElementById("footer");
    if (chips && clear && headerButtons && footer) {
      new ControlsLayout({ chips, clear, headerButtons, footer });
    }
  }

  // Shows a chip for each Air value the chart has data for.
  private syncMetricChips(): void {
    if (this.chartElement) {
      this.metricChips?.setAvailableAir(
        this.chartElement.availableAirMetrics(),
      );
    }
  }

  // Re-reads the snapshot, e.g. after a phone wakes up and may have missed
  // live messages while the page was hidden.
  private refresh(): void {
    this.wsManager.send({ type: "getData", timeRange: this.currentTimeRange });
    this.wsManager.send({ type: "getLatestReadings" });
  }

  private handleAdminAuthResult(message: AdminAuthResultMessage): void {
    if (message.success) {
      this.isAdmin = true;
      this.adminToken = message.token || null;
      this.wsManager.send({
        type: "getAlertSettings",
        adminToken: this.adminToken ?? "",
      });
      this.updateAdminUI();
      this.renderLatestReadings();
      this.pages.say("");
      this.pages.refresh();
    } else {
      this.pages.say(message.message || "Authentication failed");
    }
  }

  private handleSensorNames(message: SensorNamesMessage): void {
    this.sensorNames.clear();

    this.sensorTags.clear();

    message.data.forEach(({ sensorMac, customName, tags }) => {
      const mac = sensorMac.toLowerCase();
      // A sensor with only tags has an empty name.
      if (customName) this.sensorNames.set(mac, customName);
      if (tags?.length) this.sensorTags.set(mac, tags);
    });

    this.renderLatestReadings();
    this.pages.namesLoaded();
    this.pages.refresh();
  }

  private updateAdminUI(): void {
    const adminBtn = document.getElementById("admin-btn");

    if (adminBtn && adminBtn instanceof AdminButton) {
      adminBtn.setActive(this.isAdmin);
    }
  }

  private setupControls(): void {
    // Time range controls
    const ranges = document.querySelector<HTMLElement>(".time-range-controls");
    const select = document.getElementById("time-range-select");
    if (ranges && select instanceof HTMLSelectElement) {
      this.timeRangePicker = new TimeRangePicker(ranges, select, (range) =>
        this.pickRange(range),
      );
    }

    // Admin button
    const adminBtn = document.getElementById("admin-btn");

    if (adminBtn) {
      // Create admin button component if it doesn't exist
      if (!(adminBtn instanceof AdminButton)) {
        const adminBtnComponent = new AdminButton({
          isActive: this.isAdmin,
          onClick: () => this.pages.open("settings"),
        });

        // Replace the original element with our custom component
        adminBtn.parentNode?.replaceChild(adminBtnComponent, adminBtn);
        adminBtnComponent.id = "admin-btn";
      } else {
        // Update existing component
        const adminButton = adminBtn as AdminButton;
        // We need to access the property correctly
        if (adminButton.config) {
          adminButton.config.onClick = () => this.pages.open("settings");
        }
        adminButton.setActive(this.isAdmin);
      }
    }

    // Clear selection button events now handled by chart-element component

    // Listen for chart's custom events
    if (this.chartElement) {
      this.chartElement.addEventListener("sensors-cleared", () => {
        this.updateActiveSensorCards();
      });

      this.chartElement.addEventListener("event-opened", (e: Event) => {
        this.pages.open("event", (e as CustomEvent).detail.eventId);
      });

      this.chartElement.addEventListener("sensor-toggled", (_e: Event) => {
        // We don't need the detail for now, just update the cards
        this.updateActiveSensorCards();
      });
    }
  }

  private pickRange(range: TimeRange): void {
    this.currentTimeRange = range;
    this.wsManager.send({ type: "getData", timeRange: range });
    this.timeRangePicker?.setLoading(this.wsManager.isConnected);
    this.chartElement?.setTimeRange(range);
  }

  private logout(): void {
    this.isAdmin = false;
    this.adminToken = null;
    this.pages.setMailSettings(null);
    this.updateAdminUI();
    this.renderLatestReadings();
    this.pages.refresh();
  }

  private updateSensorCard(sensorMac: string): void {
    const reading = this.latestReadings.get(sensorMac);
    if (!reading) return;

    const sortedReadings = Array.from(this.latestReadings.values()).sort(
      (a, b) => a.sensorMac.localeCompare(b.sensorMac),
    );
    const sensorIndex = sortedReadings.findIndex(
      (r) => r.sensorMac === sensorMac,
    );

    const existingCard = this.sensorCards.get(sensorMac);
    if (existingCard) {
      existingCard.update({
        reading,
        sensorIndex,
        isAdmin: this.isAdmin,
        isActive: this.chartElement?.isSensorActive(sensorMac) || false,
        sensorNames: this.sensorNames,
        problems: this.pages.problemsOf(sensorMac),
      });
    } else {
      this.renderLatestReadings();
    }
  }

  private updateActiveSensorCards(): void {
    // Update all sensor cards to reflect their active state
    this.sensorCards.forEach((card, sensorMac) => {
      card.setActive(this.chartElement?.isSensorActive(sensorMac) || false);
    });

    // Clear button visibility is now handled by the chart-element component
  }

  private renderLatestReadings(): void {
    const container = document.getElementById("latest-readings");
    if (!container) return;

    // Clear existing cards
    this.sensorCards.forEach((card) => card.remove());
    this.sensorCards.clear();
    container.innerHTML = "";

    if (this.latestReadings.size === 0) {
      container.innerHTML =
        '<div class="no-sensors-message">No sensor data</div>';
      return;
    }

    const sortedReadings = Array.from(this.latestReadings.values()).sort(
      (a, b) => a.sensorMac.localeCompare(b.sensorMac),
    );

    this.chartElement?.setSensors(sortedReadings.map((r) => r.sensorMac));

    sortedReadings.forEach((reading, index) => {
      const sensorCard = new SensorCard({
        reading,
        sensorIndex: index,
        colors: this.colors,
        sensorNames: this.sensorNames,
        problems: this.pages.problemsOf(reading.sensorMac),
        isAdmin: this.isAdmin,
        isActive: this.chartElement?.isSensorActive(reading.sensorMac) || false,
        onHover: (sensorMac) => {
          if (this.chartElement) {
            this.chartElement.setHoveredSensor(sensorMac);
          }
        },
        onClick: (sensorMac) => {
          if (this.chartElement) {
            this.chartElement.toggleSensor(sensorMac);
            // Update active state on cards
            this.updateActiveSensorCards();
          }
        },
        // The name and tags are edited on the sensor's page.
        onEditName: (sensorMac) => this.pages.open("sensor", sensorMac),
        onOpen: (sensorMac) => this.pages.open("sensor", sensorMac),
      });

      this.sensorCards.set(reading.sensorMac, sensorCard);
      container.appendChild(sensorCard);
    });

    // Apply touch event fixes to all new sensor cards
    DeviceHelper.fixAllTouchEvents(container);
  }

  private setupCustomElements(): void {}

  private setupPWA(): void {}

  /**
   * Set up viewport manager listeners to handle resize and orientation changes
   * This centralizes all resize handling in the application
   */
  private setupViewportListeners(): void {
    this.unsubscribeResize = this.viewportManager.onResize(() => {
      if (this.chartElement) {
        // Use requestAnimationFrame to ensure the DOM has updated before adjusting canvas size
        requestAnimationFrame(() => {
          if (this.chartElement) {
            // resize() now only adjusts canvas dimensions and styles, then calls drawChart
            this.chartElement.resize();
          }
        });
      }
    });
  }

  /**
   * Set up theme service listener to handle theme changes
   */
  private setupThemeListener(): void {
    this.unsubscribeTheme = this.themeService.subscribe((theme) => {
      console.log(`Theme changed to: ${theme}`);
      // The chart component has its own theme listener,
      // but we could update other UI elements here if needed
    });
  }
}

// Create a global variable for the application instance
const app = new RuuviApp();

// Initialize the application with cleanup on page unload
window.addEventListener("beforeunload", () => {
  if (app.unsubscribeResize) app.unsubscribeResize();
  if (app.unsubscribeTheme) app.unsubscribeTheme();
});
