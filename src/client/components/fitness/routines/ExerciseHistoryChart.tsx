import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ExerciseHistoryPointDTO, ExerciseLoadMode } from '../../../../shared/types.js';
import { formatDateIso } from '../../../lib/format.js';
import { useI18n } from '../../../i18n/index.js';

export interface ExerciseHistoryChartProps {
  items: ReadonlyArray<ExerciseHistoryPointDTO>;
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
}

/** Gráfica de evolución por sesión para un ejercicio (cargada bajo demanda). */
export function ExerciseHistoryChart({ items, loadMode, loadUnit }: ExerciseHistoryChartProps) {
  const { t } = useI18n();
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={[...items]}>
          <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
          <XAxis
            dataKey="dateIso"
            tick={{ fill: '#71717a', fontSize: 11 }}
            tickFormatter={(v: string) => formatDateIso(v)}
          />
          <YAxis
            tick={{ fill: '#71717a', fontSize: 11 }}
            unit={
              loadMode === 'weight' || loadMode === 'assisted'
                ? 'kg'
                : loadMode === 'custom_number'
                  ? ''
                  : ' reps'
            }
            width={46}
          />
          <Tooltip
            labelFormatter={(v) => formatDateIso(String(v))}
            contentStyle={{
              backgroundColor: '#09090b',
              borderColor: '#27272a',
              borderRadius: '0.75rem',
              fontSize: '12px',
            }}
          />
          {loadMode === 'weight' ? (
            <>
              <Line
                type="monotone"
                dataKey="estimated1RmKg"
                name={t('catalog.chart.est1rmKg')}
                stroke="#f59e0b"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
              <Line
                type="monotone"
                dataKey="maxWeightKg"
                name={t('catalog.chart.maxWeightKg')}
                stroke="#ec4899"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
            </>
          ) : loadMode === 'assisted' ? (
            <>
              <Line
                type="monotone"
                dataKey="maxWeightKg"
                name={t('catalog.chart.minAssistKg')}
                stroke="#38bdf8"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
              <Line
                type="monotone"
                dataKey="bestSetReps"
                name={t('catalog.chart.maxReps')}
                stroke="#34d399"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
            </>
          ) : loadMode === 'custom_number' ? (
            <>
              <Line
                type="monotone"
                dataKey="maxWeightKg"
                name={t('catalog.chart.maxUnit', {
                  unit: loadUnit || t('catalog.historyValueFallback'),
                })}
                stroke="#ec4899"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
              <Line
                type="monotone"
                dataKey="bestSetReps"
                name={t('catalog.chart.maxReps')}
                stroke="#f59e0b"
                strokeWidth={2}
                dot={{ r: 3 }}
              />
            </>
          ) : (
            <Line
              type="monotone"
              dataKey="bestSetReps"
              name={t('catalog.chart.maxReps')}
              stroke="#ec4899"
              strokeWidth={2}
              dot={{ r: 3 }}
            />
          )}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
