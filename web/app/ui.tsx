import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

type ButtonVariant = "primary" | "secondary" | "danger-ghost";
type ControlSize = "default" | "small";

export function Button({ variant = "secondary", size = "default", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ControlSize }) {
  const visual = variant === "primary" ? "primary" : variant === "secondary" ? "secondary-action" : "danger-button";
  return <button {...props} className={`${visual} ${size === "small" ? "ui-small" : ""} ${className}`.trim()} />;
}

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`ui-input ${props.className || ""}`.trim()} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`ui-select ${props.className || ""}`.trim()} />;
}

export function Card({ children, className = "", ...props }: React.HTMLAttributes<HTMLElement>) {
  return <section {...props} className={`panel ${className}`.trim()}>{children}</section>;
}

export function Badge({ children, tone = "neutral", className = "" }: { children: ReactNode; tone?: "neutral" | "success" | "warning" | "danger"; className?: string }) {
  return <span className={`ui-badge ui-badge-${tone} ${className}`.trim()}>{children}</span>;
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1>{subtitle && <p className="muted">{subtitle}</p>}</div>{action}</header>;
}

export function SidebarItem({ active = false, label, icon, onClick }: { active?: boolean; label: string; icon: ReactNode; onClick: () => void }) {
  return <button type="button" className={active ? "active" : ""} aria-current={active ? "page" : undefined} onClick={onClick}><span className="nav-icon">{icon}</span><span className="sidebar-item-label">{label}</span>{active && <span className="active-arrow" aria-hidden="true">›</span>}</button>;
}
