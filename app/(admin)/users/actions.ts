"use server";

import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db, type User } from "@/lib/db";
import { logChange } from "@/lib/history";
import { nowSql } from "@/lib/format";
import { clean, cleanEmail } from "@/lib/normalize";
import { deleteUser } from "@/lib/users";

export async function addUserAction(form: FormData) {
  const admin = await requireAdmin();
  const email = cleanEmail(form.get("email"));
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) redirect("/users?error=email");
  const role = form.get("role") === "admin" ? "admin" : "editor";
  const existing = db.get<User>("SELECT * FROM users WHERE email = ?", [email]);
  if (existing && !existing.deletedAt) redirect("/users?error=exists");
  if (existing) {
    // Adding a deleted user's email again restores them, with the role (and name, if given) from the form.
    const name = clean(form.get("name")) ?? existing.name;
    db.update("users", existing.id, { deletedAt: null, role, name, updatedAt: nowSql() });
    logChange({ userId: admin.id, entityType: "user", entityId: existing.id, action: "restore", diff: { role: [existing.role, role] } });
    redirect("/users");
  }
  const user = db.insert("users", { email, name: clean(form.get("name")), role });
  logChange({ userId: admin.id, entityType: "user", entityId: user.id, action: "create", diff: { email: [null, email], role: [null, role] } });
  redirect("/users");
}

export async function setRoleAction(id: number, form: FormData) {
  const admin = await requireAdmin();
  if (id === admin.id) redirect("/users?error=self");
  const role = form.get("role") === "admin" ? "admin" : "editor";
  const user = db.find("users", id);
  if (user && !user.deletedAt && user.role !== role) {
    db.update("users", id, { role, updatedAt: nowSql() });
    logChange({ userId: admin.id, entityType: "user", entityId: id, action: "update", diff: { role: [user.role, role] } });
  }
  redirect("/users");
}

/** Soft delete: the row and its history stay, struck through on the Users page, but they can't sign in. */
export async function deleteUserAction(id: number) {
  const admin = await requireAdmin();
  if (id === admin.id) redirect("/users?error=self");
  deleteUser(id, admin.id);
  redirect("/users");
}

export async function restoreUserAction(id: number) {
  const admin = await requireAdmin();
  const user = db.find("users", id);
  if (user?.deletedAt) {
    // Users deleted before soft delete may carry a removed-<id>- prefix; give back the original email if it's free.
    const email = user.email.replace(/^removed-\d+-/, "");
    if (email !== user.email && db.get<User>("SELECT * FROM users WHERE email = ?", [email])) redirect("/users?error=exists");
    db.update("users", id, { email, deletedAt: null, updatedAt: nowSql() });
    logChange({ userId: admin.id, entityType: "user", entityId: id, action: "restore", diff: { deletedAt: [user.deletedAt, null] } });
  }
  redirect("/users");
}
