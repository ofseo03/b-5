export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      blocks: {
        Row: {
          blocked_id: string
          blocker_id: string
          created_at: string
        }
        ComputedFields: never
        Insert: {
          blocked_id: string
          blocker_id: string
          created_at?: string
        }
        Update: {
          blocked_id?: string
          blocker_id?: string
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "blocks_blocked_id_fkey"
            columns: ["blocked_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blocks_blocker_id_fkey"
            columns: ["blocker_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_rooms: {
        Row: {
          closed_at: string | null
          closed_by: string | null
          created_at: string
          id: string
          initiator_id: string
          mode: string
          partner_id: string
          partner_persona_turns: number
          partner_study_group: string | null
          persona_turns: number
          real_requested_at: string | null
          real_started_at: string | null
          study_group: string | null
        }
        ComputedFields: never
        Insert: {
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          id?: string
          initiator_id: string
          mode?: string
          partner_id: string
          partner_persona_turns?: number
          partner_study_group?: string | null
          persona_turns?: number
          real_requested_at?: string | null
          real_started_at?: string | null
          study_group?: string | null
        }
        Update: {
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          id?: string
          initiator_id?: string
          mode?: string
          partner_id?: string
          partner_persona_turns?: number
          partner_study_group?: string | null
          persona_turns?: number
          real_requested_at?: string | null
          real_started_at?: string | null
          study_group?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chat_rooms_closed_by_fkey"
            columns: ["closed_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_rooms_initiator_id_fkey"
            columns: ["initiator_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_rooms_partner_id_fkey"
            columns: ["partner_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      daily_swipes: {
        Row: {
          count: number
          day: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          count?: number
          day: string
          user_id: string
        }
        Update: {
          count?: number
          day?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "daily_swipes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          audience_id: string | null
          body: string
          created_at: string
          id: number
          kind: string | null
          persona_user_id: string | null
          phase: string
          room_id: string
          sender_type: string
          sender_user_id: string | null
        }
        ComputedFields: never
        Insert: {
          audience_id?: string | null
          body: string
          created_at?: string
          id?: number
          kind?: string | null
          persona_user_id?: string | null
          phase: string
          room_id: string
          sender_type: string
          sender_user_id?: string | null
        }
        Update: {
          audience_id?: string | null
          body?: string
          created_at?: string
          id?: number
          kind?: string | null
          persona_user_id?: string | null
          phase?: string
          room_id?: string
          sender_type?: string
          sender_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "messages_audience_id_fkey"
            columns: ["audience_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_persona_user_id_fkey"
            columns: ["persona_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "chat_rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "match_message_counts"
            referencedColumns: ["match_id"]
          },
          {
            foreignKeyName: "messages_sender_user_id_fkey"
            columns: ["sender_user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      moderation_flags: {
        Row: {
          categories: string[]
          created_at: string
          id: number
          message_id: number | null
          room_id: string | null
          source: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          categories: string[]
          created_at?: string
          id?: number
          message_id?: number | null
          room_id?: string | null
          source: string
          user_id: string
        }
        Update: {
          categories?: string[]
          created_at?: string
          id?: number
          message_id?: number | null
          room_id?: string | null
          source?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "moderation_flags_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "moderation_flags_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "chat_rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "moderation_flags_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "match_message_counts"
            referencedColumns: ["match_id"]
          },
          {
            foreignKeyName: "moderation_flags_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      onboarding_drafts: {
        Row: {
          draft: NonNullable<Json>
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          draft: NonNullable<Json>
          updated_at?: string
          user_id: string
        }
        Update: {
          draft?: NonNullable<Json>
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "onboarding_drafts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      persona_answers: {
        Row: {
          answer_text: string
          choice_ids: string[]
          created_at: string
          id: number
          parent_id: string | null
          question_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          answer_text?: string
          choice_ids?: string[]
          created_at?: string
          id?: number
          parent_id?: string | null
          question_id: string
          user_id: string
        }
        Update: {
          answer_text?: string
          choice_ids?: string[]
          created_at?: string
          id?: number
          parent_id?: string | null
          question_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "persona_answers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      persona_refinements: {
        Row: {
          answer_text: string | null
          answered_at: string | null
          created_at: string
          question: string
          section: string
          turn: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          answer_text?: string | null
          answered_at?: string | null
          created_at?: string
          question: string
          section: string
          turn: number
          user_id: string
        }
        Update: {
          answer_text?: string | null
          answered_at?: string | null
          created_at?: string
          question?: string
          section?: string
          turn?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "persona_refinements_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "personas"
            referencedColumns: ["user_id"]
          },
        ]
      }
      personas: {
        Row: {
          flag_count: number
          flagged_at: string | null
          hobbies: string[]
          ideal: string
          intro: string | null
          opener: string | null
          persona_doc: string | null
          personality: string[]
          tone: string
          updated_at: string
          user_id: string
          values: string[]
        }
        ComputedFields: never
        Insert: {
          flag_count?: number
          flagged_at?: string | null
          hobbies?: string[]
          ideal?: string
          intro?: string | null
          opener?: string | null
          persona_doc?: string | null
          personality: string[]
          tone: string
          updated_at?: string
          user_id: string
          values?: string[]
        }
        Update: {
          flag_count?: number
          flagged_at?: string | null
          hobbies?: string[]
          ideal?: string
          intro?: string | null
          opener?: string | null
          persona_doc?: string | null
          personality?: string[]
          tone?: string
          updated_at?: string
          user_id?: string
          values?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "personas_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      reports: {
        Row: {
          created_at: string
          detail: string
          id: string
          reason: string
          reporter_id: string | null
          room_id: string | null
          status: string
          target_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          detail?: string
          id?: string
          reason: string
          reporter_id?: string | null
          room_id?: string | null
          status?: string
          target_id?: string | null
        }
        Update: {
          created_at?: string
          detail?: string
          id?: string
          reason?: string
          reporter_id?: string | null
          room_id?: string | null
          status?: string
          target_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reports_reporter_id_fkey"
            columns: ["reporter_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "chat_rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "reports_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "match_message_counts"
            referencedColumns: ["match_id"]
          },
          {
            foreignKeyName: "reports_target_id_fkey"
            columns: ["target_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      survey_responses: {
        Row: {
          created_at: string
          group: string
          id: number
          match_id: string
          phase: string
          q1: number | null
          q2: number | null
          q3: number | null
          q4: number | null
          skipped: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          group?: string
          id?: number
          match_id: string
          phase: string
          q1?: number | null
          q2?: number | null
          q3?: number | null
          q4?: number | null
          skipped?: boolean
          user_id: string
        }
        Update: {
          created_at?: string
          group?: string
          id?: number
          match_id?: string
          phase?: string
          q1?: number | null
          q2?: number | null
          q3?: number | null
          q4?: number | null
          skipped?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "survey_responses_match_id_fkey"
            columns: ["match_id"]
            isOneToOne: false
            referencedRelation: "chat_rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "survey_responses_match_id_fkey"
            columns: ["match_id"]
            isOneToOne: false
            referencedRelation: "match_message_counts"
            referencedColumns: ["match_id"]
          },
          {
            foreignKeyName: "survey_responses_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      swipes: {
        Row: {
          created_at: string
          liked: boolean
          swiper_id: string
          target_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          liked: boolean
          swiper_id: string
          target_id: string
        }
        Update: {
          created_at?: string
          liked?: boolean
          swiper_id?: string
          target_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "swipes_swiper_id_fkey"
            columns: ["swiper_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "swipes_target_id_fkey"
            columns: ["target_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      users: {
        Row: {
          age: number | null
          animal: string | null
          created_at: string
          deleted_at: string | null
          gender: string | null
          group: string | null
          id: string
          is_mock: boolean
          nickname: string
          password_hash: string | null
          photo: string | null
          session_version: number
          status_text: string
        }
        ComputedFields: never
        Insert: {
          age?: number | null
          animal?: string | null
          created_at?: string
          deleted_at?: string | null
          gender?: string | null
          group?: string | null
          id?: string
          is_mock?: boolean
          nickname: string
          password_hash?: string | null
          photo?: string | null
          session_version?: number
          status_text?: string
        }
        Update: {
          age?: number | null
          animal?: string | null
          created_at?: string
          deleted_at?: string | null
          gender?: string | null
          group?: string | null
          id?: string
          is_mock?: boolean
          nickname?: string
          password_hash?: string | null
          photo?: string | null
          session_version?: number
          status_text?: string
        }
        Relationships: []
      }
    }
    Views: {
      match_message_counts: {
        Row: {
          closed_at: string | null
          created_at: string | null
          group: string | null
          initiator_id: string | null
          initiator_is_mock: boolean | null
          match_id: string | null
          mode: string | null
          partner_group: string | null
          partner_id: string | null
          partner_is_mock: boolean | null
          partner_persona_turns: number | null
          persona_message_count: number | null
          persona_turns: number | null
          real_message_count: number | null
          real_requested_at: string | null
          real_started_at: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "chat_rooms_initiator_id_fkey"
            columns: ["initiator_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_rooms_partner_id_fkey"
            columns: ["partner_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      delete_account: {
        Args: { p_user_id: string }
        Returns: {
          closed_at: string | null
          closed_by: string | null
          created_at: string
          id: string
          initiator_id: string
          mode: string
          partner_id: string
          partner_persona_turns: number
          partner_study_group: string | null
          persona_turns: number
          real_requested_at: string | null
          real_started_at: string | null
          study_group: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "chat_rooms"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      is_blocked: { Args: { a: string; b: string }; Returns: boolean }
      start_real_chat: {
        Args: { p_room_id: string; p_user_id: string }
        Returns: {
          closed_at: string | null
          closed_by: string | null
          created_at: string
          id: string
          initiator_id: string
          mode: string
          partner_id: string
          partner_persona_turns: number
          partner_study_group: string | null
          persona_turns: number
          real_requested_at: string | null
          real_started_at: string | null
          study_group: string | null
        }
        SetofOptions: {
          from: "*"
          to: "chat_rooms"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      survey_match_index: { Args: { p_match_id: string }; Returns: number }
      survey_request_index: { Args: { p_match_id: string }; Returns: number }
      visible_messages: {
        Args: { p_room_id: string; p_viewer_id: string }
        Returns: {
          audience_id: string | null
          body: string
          created_at: string
          id: number
          kind: string | null
          persona_user_id: string | null
          phase: string
          room_id: string
          sender_type: string
          sender_user_id: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "messages"
          isOneToOne: false
          isSetofReturn: true
        }
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
