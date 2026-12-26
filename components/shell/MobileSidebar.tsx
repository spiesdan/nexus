"use client";
import { SidebarTrigger } from "@/components/ui/sidebar";

/**
 * Gatilho móvel do sidebar (Abrir navegação, 44×44 no TopBar). A gaveta em si
 * é a Sheet embutida em `Sidebar` (< 1024 px); abrir/fechar não toca no cookie
 * de recolhimento do desktop.
 */
export function MobileSidebar() {
  return <SidebarTrigger mobile />;
}
