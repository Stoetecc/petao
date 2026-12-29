import { Search } from 'lucide-react';
import { useI18n } from '../../i18n/index.js';

/**
 * Construye la URL de búsqueda rápida en Google para consultar la ejecución o técnica de un ejercicio.
 */
export function buildExerciseGoogleSearchUrl(exerciseName: string, locale: 'es' | 'en' = 'es'): string {
  const trimmed = exerciseName.trim();
  const suffix = locale === 'en' ? 'exercise' : 'ejercicio';
  const query = trimmed ? `${trimmed} ${suffix}` : suffix;
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

/**
 * Botón compacto con icono de lupa para abrir una búsqueda rápida en Google del ejercicio en una pestaña nueva.
 */
export function ExerciseSearchButton({
  exerciseName,
  className = '',
}: {
  exerciseName: string;
  className?: string;
}) {
  const { locale } = useI18n();
  const trimmed = exerciseName.trim();
  if (!trimmed) return null;
  const title =
    locale === 'en' ? `Search "${trimmed}" on Google` : `Buscar "${trimmed}" en Google`;
  const ariaLabel =
    locale === 'en' ? `Search ${trimmed} on Google` : `Buscar ${trimmed} en Google`;

  return (
    <a
      href={buildExerciseGoogleSearchUrl(trimmed, locale)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      title={title}
      aria-label={ariaLabel}
      className={`inline-flex items-center justify-center rounded-lg p-1.5 text-zinc-400 hover:text-sky-300 hover:bg-zinc-800/80 transition-colors shrink-0 ${className}`}
    >
      <Search className="w-3.5 h-3.5" />
    </a>
  );
}
