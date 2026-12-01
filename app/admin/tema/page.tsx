import { redirect } from "next/navigation";

export default function AdminTemaRedirect() {
  redirect("/private/tema");
}
