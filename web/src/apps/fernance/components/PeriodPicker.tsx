import { LeftOutlined, RightOutlined } from "@ant-design/icons";
import { Button, DatePicker, Segmented, type GetProps } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useMemo, useRef, useState } from "react";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { monthLabel, rangeLabel, useFinanceContext, type PeriodMode } from "../context/FinanceContext";

type RangePickerProps = GetProps<typeof DatePicker.RangePicker>;

// Si el calendario no cabe ni hacia la derecha ni hacia la izquierda del selector (en la tableta los dos meses miden
// 734 px), se corre lo necesario para quedar dentro de la pantalla en vez de cortarse por un borde.
const POPUP_ALIGN: RangePickerProps["popupAlign"] = { overflow: { adjustX: 1, adjustY: 1, shiftX: true } };

/** «Diciembre de 2026»: solo la primera letra en mayúscula (no «Diciembre De 2026»). */
function upperFirst(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Mes (con flechas) o un rango de fechas. */
export function PeriodPicker() {
  const { periodMode, year, month, bounds, shiftMonth, setPeriodMode, setCustomRange } = useFinanceContext();
  const isMobile = useIsMobile();
  // El mismo arreglo mientras no cambie el periodo: si llega uno nuevo en cada render, el calendario vuelve al valor de
  // antes y se pierde la fecha inicial que se acaba de tocar.
  const rangeValue = useMemo<[Dayjs, Dayjs]>(() => [dayjs(bounds.from), dayjs(bounds.to)], [bounds.from, bounds.to]);

  // En el teléfono el calendario del rango muestra un solo mes (`ff-range-popup` esconde el segundo). Aquí se decide
  // cuál: al abrir, el de la fecha que se tocó; luego, el que se escoja con las flechas o al marcar una fecha. Sin esto,
  // al abrir por la fecha final de un rango de varios meses la librería deja ese mes en el segundo calendario (el que
  // no se ve) y muestra el anterior.
  const [panelMonth, setPanelMonth] = useState<Dayjs>(() => dayjs(bounds.from));
  const openRef = useRef(false);
  const singleMonth: Partial<RangePickerProps> = isMobile
    ? {
        // Las fechas se escogen en el calendario: que tocar la casilla no abra el teclado, que taparía medio calendario.
        inputReadOnly: true,
        pickerValue: [panelMonth, panelMonth],
        onPickerValueChange: (dates, info) => {
          // Solo lo que hace la persona (flechas, mes o año del encabezado); lo que la librería acomoda sola, no.
          if (info.source === "panel") setPanelMonth(dates[info.range === "end" ? 1 : 0]);
        },
        onFocus: (_event, info) => {
          if (!openRef.current) setPanelMonth(dayjs(info.range === "end" ? bounds.to : bounds.from));
        },
        onOpenChange: (open) => {
          openRef.current = open;
          // Con los atajos arriba el calendario mide unos 450 px: si el selector está bajo en la página (en Movimientos,
          // por ejemplo), la parte de abajo queda fuera de la pantalla. Se corre la página lo justo para verlo entero.
          if (open) {
            window.setTimeout(() => {
              const popup = document.querySelector<HTMLElement>(".ant-picker-dropdown.ff-range-popup:not(.ant-picker-dropdown-hidden)");
              if (!popup) return;
              // `offsetHeight`, no el alto en pantalla: mientras se abre, la animación lo muestra más bajito.
              const hidden = popup.getBoundingClientRect().top + popup.offsetHeight + 8 - window.innerHeight;
              if (hidden > 0) window.scrollBy({ top: hidden, behavior: "smooth" });
            }, 150);
          }
        },
        onCalendarChange: (dates, _texts, info) => {
          const picked = dates?.[info.range === "end" ? 1 : 0];
          if (picked) setPanelMonth(picked);
        },
      }
    : {};

  return (
    <div className={`ff-period${periodMode === "month" ? " ff-period--month" : ""}`}>
      <Segmented
        size="small"
        aria-label="Periodo"
        options={[
          { label: "Mes", value: "month" },
          { label: "Rango", value: "range" },
        ]}
        value={periodMode}
        onChange={(v) => setPeriodMode(v as PeriodMode)}
      />
      {periodMode === "month" ? (
        <>
          <Button shape="circle" icon={<LeftOutlined />} onClick={() => shiftMonth(-1)} aria-label="Mes anterior" />
          <span className="ff-period__label" aria-live="polite">
            {upperFirst(monthLabel(year, month))}
          </span>
          <Button shape="circle" icon={<RightOutlined />} onClick={() => shiftMonth(1)} aria-label="Mes siguiente" />
        </>
      ) : (
        <DatePicker.RangePicker
          aria-label={rangeLabel(bounds.from, bounds.to)}
          value={rangeValue}
          onChange={(dates) => {
            if (dates?.[0] && dates?.[1]) setCustomRange(dates[0].format("YYYY-MM-DD"), dates[1].format("YYYY-MM-DD"));
          }}
          format="D MMM YYYY"
          allowClear={false}
          classNames={{ popup: { root: "ff-range-popup" } }}
          popupAlign={POPUP_ALIGN}
          presets={[
            { label: "Este mes", value: [dayjs().startOf("month"), dayjs().endOf("month")] },
            { label: "Mes anterior", value: [dayjs().subtract(1, "month").startOf("month"), dayjs().subtract(1, "month").endOf("month")] },
            { label: "Últimos 3 meses", value: [dayjs().subtract(2, "month").startOf("month"), dayjs().endOf("month")] },
            { label: "Este año", value: [dayjs().startOf("year"), dayjs().endOf("year")] },
          ]}
          {...singleMonth}
        />
      )}
    </div>
  );
}
