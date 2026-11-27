"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

type ResolvedTheme = "light" | "dark";

export function ThemeToggle() {
    const [theme, setTheme] = useState<ResolvedTheme>("light");

    useEffect(() => {
        setTheme(document.documentElement.dataset.theme === "dark" ? "dark" : "light");
    }, []);

    const toggle = () => {
        const next: ResolvedTheme = theme === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = next;
        try {
            window.localStorage.setItem("cod-theme", next);
        } catch {
            // storage may be unavailable in private contexts; the theme still applies
        }
        setTheme(next);
    };

    const label = theme === "dark" ? "Switch to light theme" : "Switch to dark theme";

    return (
        <button className="icon-btn" onClick={toggle} aria-label={label} title={label} type="button">
            {theme === "dark" ? <Sun /> : <Moon />}
        </button>
    );
}