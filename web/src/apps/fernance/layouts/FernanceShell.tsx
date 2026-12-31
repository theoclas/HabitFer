import {
  BankOutlined,
  BarChartOutlined,
  BulbOutlined,
  CalendarOutlined,
  CreditCardOutlined,
  MoonOutlined,
  PieChartOutlined,
  PlusOutlined,
  ScheduleOutlined,
  SunOutlined,
  UnorderedListOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { App as AntApp, Button, ConfigProvider, Skeleton } from "antd";
import { useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { ProfileModal } from "../../../components/ProfileModal";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { AppSwitcher } from "../../../platform/AppSwitcher";
import { setLastApp } from "../../../platform/apps";
import { QuickAddSheet } from "../components/QuickAddSheet";
import { SavedDataNotice } from "../components/SavedDataNotice";
import { FinanceProvider, useFinanceContext } from "../context/FinanceContext";
import { tumbagaThemeFor } from "../theme/tumbagaTheme";
import { useFfTheme, type FfThemePref } from "../theme/useFfTheme";
import "../theme/ferfinance.css";

const BASE = "/app/fernance";
const NAV = [
  { key: BASE, label: "Resumen", icon: <PieChartOutlined /> },
  { key: `${BASE}/balance`, label: "Balance", icon: <BarChartOutlined /> },
  { key: `${BASE}/movements`, label: "Movimientos", icon: <UnorderedListOutlined /> },
  { key: `${BASE}/credits`, label: "Créditos", icon: <CreditCardOutlined /> },
  { key: `${BASE}/plan`, label: "Planear", icon: <CalendarOutlined /> },
  { key: `${BASE}/responsibilities`, label: "Responsabilidades", icon: <ScheduleOutlined /> },
  { key: `${BASE}/accounts`, label: "Cuentas", icon: <BankOutlined /> },
];
/**
 * En el teléfono, Cuentas y Responsabilidades van arriba (un ícono cada una) para que la barra de abajo quepa, y
 * Movimientos comparte botón con Balance (arriba de las dos páginas se escoge cuál ver).
 */
const ACCOUNTS = `${BASE}/accounts`;
const RESPONSIBILITIES = `${BASE}/responsibilities`;
const BALANCE = `${BASE}/balance`;
const MOVEMENTS = `${BASE}/movements`;
const MOBILE_NAV = NAV.filter((n) => n.key !== ACCOUNTS && n.key !== RESPONSIBILITIES && n.key !== MOVEMENTS);

const NEXT_PREF: Record<FfThemePref, FfThemePref> = { auto: "light", light: "dark", dark: "auto" };
const PREF_LABEL: Record<FfThemePref, string> = {
  auto: "Tema: el del teléfono",
  light: "Tema: claro",
  dark: "Tema: oscuro",
};

/** FerFinance: tus finanzas, con su propio encabezado, tema Tumbaga, barra de abajo y el botón de anotar. */
export function FernanceShell() {
  // Una sola vez: el tema vive aquí y baja al resto.
  const { pref, mode, setPref } = useFfTheme();
  return (
    <ConfigProvider theme={tumbagaThemeFor(mode)}>
      <AntApp>
        <FinanceProvider>
          <ShellBody pref={pref} setPref={setPref} />
        </FinanceProvider>
      </AntApp>
    </ConfigProvider>
  );
}

function ShellBody({ pref, setPref }: { pref: FfThemePref; setPref: (p: FfThemePref) => void }) {
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const location = useLocation();
  const { openQuickAdd, quickAdd, accountId, accountsLoaded } = useFinanceContext();
  const [profileOpen, setProfileOpen] = useState(false);

  useEffect(() => {
    setLastApp("fernance");
  }, []);

  // Al pasar a otra pantalla, se empieza arriba (los enlaces del Balance están lejos del principio de la página).
  // Solo cambia con la ruta: los filtros de la dirección (?tipo=…) no mueven la página.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  // En el computador, la tecla «n» abre «Anotar» (si no se está escribiendo en un campo).
  useEffect(() => {
    if (isMobile) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "n" || e.ctrlKey || e.metaKey || e.altKey || quickAdd) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (document.querySelector(".ant-modal-wrap, .ant-drawer-open")) return;
      e.preventDefault();
      openQuickAdd(accountId ? { accountId } : {});
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isMobile, quickAdd, openQuickAdd, accountId]);

  // Las categorías se abren desde Cuentas; las tarjetas, desde Créditos.
  const path = location.pathname.startsWith(`${BASE}/categories`)
    ? ACCOUNTS
    : location.pathname.startsWith(`${BASE}/cards`)
      ? `${BASE}/credits`
      : location.pathname;
  const current = NAV.find((n) => n.key !== BASE && path.startsWith(n.key))?.key ?? BASE;
  // En la barra de abajo, Movimientos vive dentro de Balance.
  const mobileCurrent = current === MOVEMENTS ? BALANCE : current;
  const themeIcon = pref === "auto" ? <BulbOutlined /> : pref === "light" ? <SunOutlined /> : <MoonOutlined />;
  const add = () => openQuickAdd(accountId ? { accountId } : {});

  return (
    <div className="ff-shell">
      <header className="ff-header">
        <div className="ff-brand">
          <span className="ff-brand__mark" aria-hidden="true" />
          <span className="ff-brand__name">FerFinance</span>
        </div>
        {!isMobile && (
          <nav className="ff-topnav" aria-label="Secciones de FerFinance">
            {NAV.map((item) => (
              <button
                key={item.key}
                type="button"
                className="ff-navlink"
                aria-current={current === item.key ? "page" : undefined}
                onClick={() => navigate(item.key)}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}
        <div className="ff-header__actions">
          {!isMobile && (
            <Button type="primary" icon={<PlusOutlined />} onClick={add} title="Anotar (tecla N)">
              Anotar
            </Button>
          )}
          {isMobile && (
            <button
              type="button"
              className="ff-icon-btn"
              onClick={() => navigate(RESPONSIBILITIES)}
              aria-label="Responsabilidades"
              aria-current={current === RESPONSIBILITIES ? "page" : undefined}
              title="Responsabilidades"
            >
              <ScheduleOutlined />
            </button>
          )}
          {isMobile && (
            <button
              type="button"
              className="ff-icon-btn"
              onClick={() => navigate(ACCOUNTS)}
              aria-label="Cuentas"
              aria-current={current === ACCOUNTS ? "page" : undefined}
              title="Cuentas"
            >
              <BankOutlined />
            </button>
          )}
          <button
            type="button"
            className="ff-icon-btn"
            onClick={() => setPref(NEXT_PREF[pref])}
            aria-label={`${PREF_LABEL[pref]}. Toca para cambiar`}
            title={PREF_LABEL[pref]}
          >
            {themeIcon}
          </button>
          <button type="button" className="ff-icon-btn" onClick={() => setProfileOpen(true)} aria-label="Tu cuenta">
            <UserOutlined />
          </button>
          <AppSwitcher compact={isMobile} />
        </div>
      </header>

      <main className="ff-main">
        <SavedDataNotice />
        {/* Primero se sabe con qué cuenta abre: así no se ven un momento las cifras de todas. */}
        {accountsLoaded ? <Outlet /> : <Skeleton active paragraph={{ rows: 8 }} />}
      </main>

      {isMobile && (
        <nav className="ff-tabbar" aria-label="Secciones de FerFinance">
          {MOBILE_NAV.slice(0, 2).map((item) => (
            <button key={item.key} type="button" className="ff-tab" aria-current={mobileCurrent === item.key ? "page" : undefined} onClick={() => navigate(item.key)}>
              {item.icon}
              {item.label}
            </button>
          ))}
          <button type="button" className="ff-fab" onClick={add} aria-label="Anotar un gasto, un ingreso o una transferencia">
            <PlusOutlined />
            <span>Anotar</span>
          </button>
          {MOBILE_NAV.slice(2).map((item) => (
            <button key={item.key} type="button" className="ff-tab" aria-current={mobileCurrent === item.key ? "page" : undefined} onClick={() => navigate(item.key)}>
              {item.icon}
              {item.label}
            </button>
          ))}
        </nav>
      )}

      <QuickAddSheet />
      <ProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
    </div>
  );
}
