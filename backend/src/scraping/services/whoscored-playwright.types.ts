export interface EquipoWhoScoredDescubierto {
  whoScoredTeamId: string;
  nombre: string;
  url: string;
}

export interface EstructuraCompeticionWhoScored {
  tournamentId: number;
  seasonId: number;
  stageId: number;
  competencia: string;
  etapa: string;
  temporadaEtiqueta?: string;
  equipos: EquipoWhoScoredDescubierto[];
  bloqueoDetectado?: boolean;
  motivoBloqueo?: string | null;
}
