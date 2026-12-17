export interface Class { id: string; name: string; created_at: string }

export type StudentStatus = 'pending' | 'active' | 'inactive'
export interface Student {
  id: string
  user_id: string | null
  full_name: string
  email: string
  roll_no: string | null
  class_id: string | null
  phone: string | null
  avatar_path: string | null
  status: StudentStatus
  created_at: string
  /** present when selected with STUDENT_SELECT */
  class?: { id: string; name: string } | null
}
export const STUDENT_SELECT = '*, class:classes(id,name)'

export type AttendanceStatus = 'present' | 'absent' | 'late'
export interface Attendance { id: string; student_id: string; date: string; status: AttendanceStatus; created_at: string }

export interface Mark { id: string; student_id: string; subject: string; exam: string; score: number; max_score: number; created_at: string }

export interface Announcement { id: string; title: string; body: string; author: string; created_at: string }

export interface Material { id: string; title: string; path: string; file_name: string; size: number; created_at: string }
