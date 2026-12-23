import { solve } from "./palette.js";

const ICON_BADGE = {
    active:      { fill: "rgb(44,134,89)",  stroke: "rgb(255,255,255)" },
    information: { fill: "rgb(127,135,143)", stroke: "rgb(255,255,255)" },
};

const ICON_BADGE_RADIUS_RATIO = 5 / 32;
const ICON_BADGE_STROKE_RATIO = 0.3;

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

const REPORT_URL = "./reference/test.json";
const REPORT_ROW_MAXIMUM = 32;
const REPORT_CELL_COUNT = 7;

const COMMAND_IDENTIFIER = Object.freeze({
    SET_TEXT: 1,
    SET_VALUE: 2,
    SET_ATTRIBUTE: 3,
    REMOVE_ATTRIBUTE: 4,
    ADD_CLASS: 5,
    REMOVE_CLASS: 6,
    SET_STYLE: 7,
    REMOVE_STYLE: 8,
    SHOW_MODAL: 9,
    CLOSE: 10,
    FOCUS: 11,
    JS_FN: 12,
    ERROR: 13,
    FETCH: 14,
    RELOAD: 15,
    READ_FILE: 16,
    SET_QUERY_PARAMETER: 17,
    SET_TIMEOUT: 18,
});

const ATTRIBUTES = [
    null,
    "aria-current",
    "checked",
    "content",
    "data-color-scheme",
    "data-inline-align",
    "data-surround",
    "disabled",
    "hidden",
    "href",
    "lang",
    "max",
    "src",
    "type",
];

const S = {
    root: document.documentElement,
    eruda: false,
    header_button: null,
    icon_badge: null,
    outputs: new Map(),
    steps: new Map(),
    step_buttons: new Map(),
};

const COPIED_IN_MS = 2000;
const COPY_BUTTON = 'pre > button[data-sign="copy"]';
const PASSWORD_TOGGLE = 'input[type="checkbox"][data-facet="eye"][aria-controls]';

function start() {
    const params = new URLSearchParams(location.search);
    S.eruda = params.has("eruda");
    if (S.eruda) {
        const s = document.createElement("script");
        s.src = "https://cdn.jsdelivr.net/npm/eruda@3.4.3/eruda.js";
        s.integrity = "sha384-weDBY9jeIj4NqaiZF9f6PMAMMY4lIu+0CAI+TjBIE73RctCQOxDoEHltYnstRszI";
        s.crossOrigin = "anonymous";
        s.onload = () => eruda.init();
        document.body.appendChild(s);
    }

    const tab = document.getElementById(params.get("tab") ?? "");
    if (tab?.matches('input[type="radio"][role="tab"]')) tab.checked = true;

    for (const input of document.querySelectorAll('input[type="checkbox"][data-indeterminate]')) {
        input.indeterminate = true;
    }

    S.header_button = document.getElementById("header_button");
    const scheme = document.querySelector(`input[name="color-scheme"][value="${preferred_color_scheme()}"]`)
        ?? document.querySelector('input[name="color-scheme"]');
    if (scheme) {
        scheme.checked = true;
        set_color_scheme(scheme);
    }

    const link = [...document.querySelectorAll('link[rel~="icon"]')].find((link) => link.href && !link.href.startsWith("data:,"));
    if (link && document.querySelector('input[name="icon-badge"]')) {
        const overlay = document.createElement("link");
        overlay.rel = "icon";
        overlay.type = "image/svg+xml";
        overlay.setAttribute("sizes", "any");
        S.icon_badge = { link, overlay, base: null };
    }

    for (const input of document.querySelectorAll('input[inputmode="numeric"]:not([aria-disabled="true"])')) {
        const step = Number(input.step) || 1;
        const min = input.min === "" ? -Infinity : Number(input.min);
        const max = input.max === "" ? Infinity : Number(input.max);
        S.steps.set(input, { step, min, max });
        const label = input.closest("label");
        if (!label) continue;
        for (const button of label.querySelectorAll("button[data-sign]")) {
            S.step_buttons.set(button, { input, sign: button.dataset.sign === "plus" ? 1 : -1 });
        }
    }

    for (const output of document.querySelectorAll("output[for]")) {
        const input = document.getElementById(output.htmlFor.value);
        if (!input) continue;
        S.outputs.set(input, output);
        draw_output(input);
    }

    if (document.getElementById("tabpanel-4_table")) load_report();
    if (S.icon_badge) load_icon_badge();

    bind();
}

function execute(command_identifier, id, ...args) {
    if (command_identifier === COMMAND_IDENTIFIER.SET_QUERY_PARAMETER) {
        const [query] = args;
        if (query === undefined) return;
        const url = new URL(location.href);
        url.search = query;
        history.replaceState(history.state, "", url);
        return;
    }

    const el = document.getElementById(id);
    if (!el) return;
    switch (command_identifier) {
        case COMMAND_IDENTIFIER.SET_TEXT: el.textContent = args[0] ?? ""; break;
        case COMMAND_IDENTIFIER.SET_ATTRIBUTE: {
            const name = ATTRIBUTES[args[0]];
            if (name === "checked") el.checked = true;
            else el.setAttribute(name, args[1] ?? "");
            break;
        }
        case COMMAND_IDENTIFIER.REMOVE_ATTRIBUTE: {
            const name = ATTRIBUTES[args[0]];
            if (name === "checked") el.checked = false;
            else el.removeAttribute(name);
            break;
        }
    }
}

function execute_attribute(command_identifier, id, attribute, value) {
    execute(command_identifier, id, ATTRIBUTES.indexOf(attribute), value);
}

function toggle_password(checkbox) {
    execute_attribute(COMMAND_IDENTIFIER.SET_ATTRIBUTE, checkbox.getAttribute("aria-controls"), "type", checkbox.checked ? "text" : "password");
}

async function load_report() {
    let report;
    try {
        const response = await fetch(REPORT_URL);
        if (!response.ok) throw new Error(`${response.status}`);
        report = await response.json();
    } catch (err) {
        execute(COMMAND_IDENTIFIER.SET_TEXT, "tabpanel-4_p", `${REPORT_URL}: ${err?.message ?? err}`);
        return;
    }
    for (const command of build_report_commands(report)) execute(...command);
}

function build_report_commands(report) {
    const hidden = ATTRIBUTES.indexOf("hidden");
    const groups = group_findings(report);
    const failing = groups.filter((g) => g.outcome === "FAIL").length;
    const shown = Math.min(groups.length, REPORT_ROW_MAXIMUM);
    const commands = [
        [COMMAND_IDENTIFIER.SET_TEXT, "tabpanel-4_p", `Generated: ${report.generated} — ${report.guideline} — ${report.schemes.length} schemes`],
        [COMMAND_IDENTIFIER.SET_TEXT, "tabpanel-4_caption",
            `${groups.length} findings across ${report.results.length} scans — ${failing} failing, ${groups.length - failing} needing review` +
            (shown < groups.length ? ` — ${shown} shown` : "")],
    ];
    if (groups.length > 0) commands.push([COMMAND_IDENTIFIER.REMOVE_ATTRIBUTE, "tabpanel-4_table", hidden]);

    for (let index = 0; index < REPORT_ROW_MAXIMUM; index++) {
        const row = `tabpanel-4_tr-${index + 1}`;
        const g = groups[index];
        if (!g) {
            commands.push([COMMAND_IDENTIFIER.SET_ATTRIBUTE, row, hidden]);
            continue;
        }
        const cells = [
            g.criterion.level,
            g.criterion.name,
            g.rule_id,
            g.outcome,
            g.state,
            g.schemes.size === report.schemes.length ? "all" : [...g.schemes].join(", "),
            String(g.paths.size),
        ];
        commands.push([COMMAND_IDENTIFIER.SET_TEXT, `${row}_th`, g.criterion.num]);
        for (let cell = 0; cell < REPORT_CELL_COUNT; cell++) {
            commands.push([COMMAND_IDENTIFIER.SET_TEXT, `${row}_td-${cell + 1}`, cells[cell]]);
        }
        commands.push([COMMAND_IDENTIFIER.REMOVE_ATTRIBUTE, row, hidden]);
    }
    return commands;
}

function group_findings(report) {
    const groups = new Map();
    for (const result of report.results) {
        for (const finding of result.findings) {
            const criteria = finding.criteria.length ? finding.criteria : [{ num: "—", level: "", name: "Unmapped" }];
            for (const criterion of criteria) {
                const state = finding.state ?? "default";
                const key = `${criterion.num}|${finding.ruleId}|${finding.reasonId}|${finding.outcome}|${state}`;
                let g = groups.get(key);
                if (!g) {
                    g = { criterion, rule_id: finding.ruleId, outcome: finding.outcome, state, schemes: new Set(), paths: new Set() };
                    groups.set(key, g);
                }
                g.schemes.add(result.scheme);
                g.paths.add(finding.path);
            }
        }
    }
    const order = (num) => num.split(".").map((n) => n.padStart(3, "0")).join(".");
    return [...groups.values()].sort((a, b) =>
        order(a.criterion.num).localeCompare(order(b.criterion.num)) ||
        (a.outcome === b.outcome ? 0 : a.outcome === "FAIL" ? -1 : 1) ||
        b.paths.size - a.paths.size);
}

const toast_cycles = new WeakMap();

const cancel_toast_cycle = (el) => {
    const cycle = toast_cycles.get(el);
    if (!cycle) return;
    clearTimeout(cycle.timer);
    cycle.controller.abort();
};

const js_fn = {
    hide_toast: (el) => {
        cancel_toast_cycle(el);
        const controller = new AbortController();
        const finish = () => {
            clearTimeout(fallback);
            el.classList.remove("hide");
            el.hidden = true;
        };
        el.classList.replace("show", "hide");
        el.addEventListener("transitionend", finish, { once: true, signal: controller.signal });
        const fallback = setTimeout(finish, 250);
        toast_cycles.set(el, { timer: fallback, controller });
    },
    show_toast: (el) => {
        cancel_toast_cycle(el);
        el.classList.remove("hide");
        el.hidden = false;
        requestAnimationFrame(() => requestAnimationFrame(() => {
            el.classList.add("show");
            const timer = setTimeout(() => js_fn.hide_toast(el), 3000);
            toast_cycles.set(el, { timer, controller: new AbortController() });
        }));
    },
};

window.js_fn = js_fn;

function on_change(e) {
    const target = e.target;
    if (target.matches(PASSWORD_TOGGLE)) {
        toggle_password(target);
        return;
    }
    switch (target.name) {
        case "color-scheme": set_color_scheme(target); break;
        case "hue":          apply_hue(Number(target.value)); break;
        case "icon-badge":   draw_icon_badge(); break;
        case "tab":          set_tab(target); break;
    }
}

const copied_timers = new WeakMap();

async function copy_code(button) {
    try {
        await navigator.clipboard.writeText(button.parentElement.querySelector("code").textContent);
    } catch (err) {
        console.warn("copy: failed to write to the clipboard.", err);
        return;
    }
    button.setAttribute("aria-pressed", "true");
    clearTimeout(copied_timers.get(button));
    copied_timers.set(button, setTimeout(() => button.removeAttribute("aria-pressed"), COPIED_IN_MS));
}

function on_click(e) {
    const copy_button = e.target.closest(COPY_BUTTON);
    if (copy_button) {
        copy_code(copy_button);
        return;
    }
    const button = S.step_buttons.get(e.target.closest("button[data-sign]"));
    if (!button) return;
    step_value(button.input, button.sign);
}

function on_input(e) {
    if (S.outputs.has(e.target)) draw_output(e.target);
}

function draw_output(input) {
    S.outputs.get(input).textContent = input instanceof HTMLTextAreaElement ? input.textLength : input.value;
}

function on_keydown(e) {
    if (!S.steps.has(e.target)) return;
    const sign = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
    if (!sign) return;
    e.preventDefault();
    step_value(e.target, sign);
}

function on_submit(e) {
    if (S.eruda) e.preventDefault();
    for (const checkbox of e.target.querySelectorAll(PASSWORD_TOGGLE)) {
        if (!checkbox.checked) continue;
        checkbox.checked = false;
        toggle_password(checkbox);
    }
}

function step_value(input, sign) {
    const { step, min, max } = S.steps.get(input);
    const next = (Number(input.value) || 0) + sign * step;
    input.value = Math.min(max, Math.max(min, next));
    input.dispatchEvent(new Event("input", { bubbles: true }));
}

function bind() {
    document.addEventListener("change", on_change);
    document.addEventListener("click", on_click);
    document.addEventListener("input", on_input);
    document.addEventListener("keydown", on_keydown);
    document.addEventListener("submit", on_submit);

    document.addEventListener("focusin", (e) => {
        if (e.target.matches('input[inputmode="numeric"][maxlength]')) e.target.select();
    });
}

function set_color_scheme(radio) {
    S.root.setAttribute("data-color-scheme", radio.value);
    if (S.header_button) S.header_button.textContent = radio.nextElementSibling.textContent;
}

function set_tab(radio) {
    const params = new URLSearchParams(location.search);
    params.set("tab", radio.id);
    execute(COMMAND_IDENTIFIER.SET_QUERY_PARAMETER, null, params.toString());
}

function apply_hue(hue) {
    const result = solve(hue);
    if (!result) return;
    S.root.style.setProperty("--color-emphasis-ink", result);
}

async function load_icon_badge() {
    try {
        const response = await fetch(S.icon_badge.link.href);
        if (!response.ok) throw new Error(`${response.status}`);
        const blob = await response.blob();
        S.icon_badge.base = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.addEventListener("load", () => resolve(reader.result));
            reader.addEventListener("error", () => reject(reader.error));
            reader.readAsDataURL(blob);
        });
    } catch (err) {
        console.warn("icon-badge: failed to load base icon image.", err);
        return;
    }
    draw_icon_badge();
}

function draw_icon_badge() {
    if (!S.icon_badge) return;
    const { link, overlay, base } = S.icon_badge;
    const badge = ICON_BADGE[document.querySelector('input[name="icon-badge"]:checked')?.value];
    if (!badge || !base) {
        overlay.replaceWith(link);
        return;
    }

    const radius = ICON_BADGE_RADIUS_RATIO;
    const stroke = radius * ICON_BADGE_STROKE_RATIO;
    const center = 1 - radius - stroke;

    const svg = document.createElementNS(SVG_NAMESPACE, "svg");
    svg.setAttribute("viewBox", "0 0 1 1");
    const image = document.createElementNS(SVG_NAMESPACE, "image");
    const circle = document.createElementNS(SVG_NAMESPACE, "circle");
    const attributes = [
        [image, { href: base, width: 1, height: 1 }],
        [circle, { cx: center, cy: center, r: radius, fill: badge.fill, "paint-order": "stroke", stroke: badge.stroke, "stroke-width": stroke * 2 }],
    ];
    for (const [element, map] of attributes) {
        for (const [name, value] of Object.entries(map)) element.setAttribute(name, value);
    }
    svg.append(image, circle);

    overlay.href = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
    link.replaceWith(overlay);
}

function preferred_color_scheme() {
    const scheme = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    const contrast = window.matchMedia("(prefers-contrast: more)").matches ? "-more-contrast"
        : window.matchMedia("(prefers-contrast: less)").matches ? "-less-contrast"
        : "";
    return `${scheme}${contrast}`;
}

start();
