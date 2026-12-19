import { BadRequestException } from "@nestjs/common";
import { PROJECT_DATE_TIME_ZONE } from "../../modules/project/project.constants";

function toHoChiMinhDateKey(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(`Invalid date filter value: ${value}`);
  }
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: PROJECT_DATE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(parsed);
}

export function parseDateRangeBounds(
  from?: string,
  to?: string,
  label = "date",
): { gte?: Date; lte?: Date } {
  const fromKey = from?.trim() ? toHoChiMinhDateKey(from.trim()) : undefined;
  const toKey = to?.trim() ? toHoChiMinhDateKey(to.trim()) : undefined;

  if (fromKey && toKey && fromKey > toKey) {
    throw new BadRequestException(
      `Invalid ${label} range: start date cannot be after end date`,
    );
  }

  return {
    ...(fromKey ? { gte: new Date(`${fromKey}T00:00:00.000+07:00`) } : {}),
    ...(toKey ? { lte: new Date(`${toKey}T23:59:59.999+07:00`) } : {}),
  };
}
