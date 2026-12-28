import { Search } from 'lucide-react';

/**
 * Construye la URL de búsqueda rápida en Google para consultar la ejecución o técnica de un ejercicio.
 */
export function buildExerciseGoogleSearchUrl(exerciseName: string): string {
  const trimmed = exerciseName.trim();
  const query = trimmed ? `${trimmed} ejercicio` : 'ejercicio';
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
  const trimmed = exerciseName.trim();
  if (!trimmed) return null;

  return (
    <a
      href={buildExerciseGoogleSearchUrl(trimmed)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      title={`Buscar "${trimmed}" en Google`}
      aria-label={`Buscar ${trimmed} en Google`}
      className={`inline-flex items-center justify-center rounded-lg p-1 text-zinc-500 hover:text-sky-300 hover:bg-zinc-800/80 transition-colors shrink-0 ${className}`}
    >
      <Search className="w-3.5 h-3.5" />
    </a>
  );
}
