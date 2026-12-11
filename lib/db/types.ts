/** Row types, in camelCase as the app uses them (columns are snake_case; see db/schema.sql). */

export type Role = "admin" | "editor";

export type User = {
  id: number;
  email: string;
  name: string | null;
  role: Role;
  lastLoginAt: string | null;
  /** When the user was deleted (soft: the row and its history stay, but they can't sign in). */
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Region = { id: number; name: string; parentId: number | null };

export type Group = {
  id: number;
  name: string;
  notes: string | null;
  intergroupId: string | null;
  areaId: string | null;
  areaRecord: Record<string, unknown> | null;
  areaSyncedAt: string | null;
  inferred: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AreaGroup = {
  serviceNumber: string;
  name: string;
  city: string | null;
  district: string | null;
  status: string | null;
  record: Record<string, unknown>;
  syncedAt: string;
};

export type Contact = {
  id: number;
  groupId: number;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  termStart: string | null;
  termEnd: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Location = {
  id: number;
  name: string | null;
  formattedAddress: string;
  latitude: number | null;
  longitude: number | null;
  geocodedLatitude: number | null;
  geocodedLongitude: number | null;
  regionId: number | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Meeting = {
  id: number;
  slug: string;
  name: string;
  day: number | null;
  time: string | null;
  endTime: string | null;
  types: string[];
  notes: string | null;
  groupId: number | null;
  locationId: number | null;
  approximateAddress: string | null;
  latitude: number | null;
  longitude: number | null;
  regionId: number | null;
  conferenceUrl: string | null;
  conferenceUrlNotes: string | null;
  conferencePhone: string | null;
  conferencePhoneNotes: string | null;
  website: string | null;
  email: string | null;
  venmo: string | null;
  paypal: string | null;
  square: string | null;
  source: string | null;
  sourceId: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type RequestData = Partial<{
  name: string;
  day: number | null;
  time: string | null;
  endTime: string | null;
  types: string[];
  notes: string | null;
  groupName: string | null;
  attendance: "in_person" | "hybrid" | "online";
  locationName: string | null;
  address: string | null; // in person / hybrid
  city: string | null; // online only, e.g. "San Pedro, CA, USA"
  locationNotes: string | null;
  conferenceUrl: string | null;
  conferenceUrlNotes: string | null;
  conferencePhone: string | null;
  conferencePhoneNotes: string | null;
  website: string | null;
  email: string | null;
  venmo: string | null;
  paypal: string | null;
}>;

export type MeetingRequest = {
  id: number;
  kind: "new" | "change" | "close";
  meetingId: number | null;
  data: RequestData;
  message: string | null;
  submitterName: string | null;
  submitterEmail: string | null;
  status: "pending" | "approved" | "declined";
  reviewedBy: number | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  createdAt: string;
};

export type Diff = Record<string, [unknown, unknown]>;

export type EntityType = "meeting" | "group" | "location" | "contact" | "request" | "user";

export type Change = {
  id: number;
  userId: number | null;
  entityType: EntityType;
  entityId: number;
  action: string;
  diff: Diff | null;
  requestId: number | null;
  createdAt: string;
};

export type Tables = {
  users: User;
  login_tokens: { tokenHash: string; userId: number; expiresAt: string; usedAt: string | null };
  sessions: { idHash: string; userId: number; expiresAt: string; createdAt: string };
  regions: Region;
  groups: Group;
  area_groups: AreaGroup;
  contacts: Contact;
  locations: Location;
  meetings: Meeting;
  requests: MeetingRequest;
  changes: Change;
};
export type Table = keyof Tables;
