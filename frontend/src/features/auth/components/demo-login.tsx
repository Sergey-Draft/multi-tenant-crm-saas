"use client"

import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// Matches backend/src/seed/demo-seed.ts: `${role}_${slug}@demo.crm`
const DEMO_PASSWORD = "demo1234";

const companies = [
  { slug: "web", name: "Веб-студия «Пиксель»" },
  { slug: "auto", name: "Автосервис «Мотор-Сервис»" },
  { slug: "repair", name: "Ремонт квартир «Дом под ключ»" },
  { slug: "paint", name: "Малярно-кузовной цех «Колор»" },
];

const roles = [
  { key: "owner", label: "Владелец" },
  { key: "admin", label: "Админ" },
  { key: "manager", label: "Менеджер" },
  { key: "employee", label: "Сотрудник" },
];

interface DemoLoginProps {
  disabled: boolean;
  onLogin: (email: string, password: string) => void;
}

export function DemoLogin({ disabled, onLogin }: DemoLoginProps) {
  const [company, setCompany] = useState(companies[0].slug);

  return (
    <div className="mt-6 rounded-lg border p-4 space-y-3">
      <div className="text-sm font-medium">Демо-доступ</div>

      <Select value={company} onValueChange={setCompany}>
        <SelectTrigger className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {companies.map((c) => (
            <SelectItem key={c.slug} value={c.slug}>
              {c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <div className="grid grid-cols-2 gap-2">
        {roles.map((r) => (
          <Button
            key={r.key}
            type="button"
            variant="outline"
            disabled={disabled}
            onClick={() => onLogin(`${r.key}_${company}@demo.crm`, DEMO_PASSWORD)}
          >
            {r.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
