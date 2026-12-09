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
    PostgrestVersion: "14.15"
  }
  public: {
    Tables: {
      app_settings: {
        Row: {
          description: string | null
          key: string
          updated_at: string
          value: string | null
        }
        ComputedFields: never
        Insert: {
          description?: string | null
          key: string
          updated_at?: string
          value?: string | null
        }
        Update: {
          description?: string | null
          key?: string
          updated_at?: string
          value?: string | null
        }
        Relationships: []
      }
      attendance_employees: {
        Row: {
          active: boolean
          code: string
          created_at: string
          failed_attempts: number
          full_name: string
          id: string
          locked_until: string | null
          pay_amount_cents: number | null
          pay_frequency: string
          pay_kind: string | null
          pay_weekday: number
          pin_hash: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          code: string
          created_at?: string
          failed_attempts?: number
          full_name: string
          id?: string
          locked_until?: string | null
          pay_amount_cents?: number | null
          pay_frequency?: string
          pay_kind?: string | null
          pay_weekday?: number
          pin_hash: string
        }
        Update: {
          active?: boolean
          code?: string
          created_at?: string
          failed_attempts?: number
          full_name?: string
          id?: string
          locked_until?: string | null
          pay_amount_cents?: number | null
          pay_frequency?: string
          pay_kind?: string | null
          pay_weekday?: number
          pin_hash?: string
        }
        Relationships: []
      }
      attendance_records: {
        Row: {
          auto_closed: boolean
          clock_in: string
          clock_out: string | null
          created_at: string
          device_id: string | null
          edited_by: string | null
          employee_id: string
          id: string
          notes: string | null
          register_id: string | null
          scheduled_end: string | null
          scheduled_start: string | null
        }
        ComputedFields: never
        Insert: {
          auto_closed?: boolean
          clock_in: string
          clock_out?: string | null
          created_at?: string
          device_id?: string | null
          edited_by?: string | null
          employee_id: string
          id?: string
          notes?: string | null
          register_id?: string | null
          scheduled_end?: string | null
          scheduled_start?: string | null
        }
        Update: {
          auto_closed?: boolean
          clock_in?: string
          clock_out?: string | null
          created_at?: string
          device_id?: string | null
          edited_by?: string | null
          employee_id?: string
          id?: string
          notes?: string | null
          register_id?: string | null
          scheduled_end?: string | null
          scheduled_start?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attendance_records_edited_by_fkey"
            columns: ["edited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_records_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "attendance_employees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "attendance_records_register_id_fkey"
            columns: ["register_id"]
            isOneToOne: false
            referencedRelation: "cash_registers"
            referencedColumns: ["id"]
          },
        ]
      }
      attendance_schedules: {
        Row: {
          employee_id: string
          end_time: string
          id: string
          start_time: string
          weekday: number
        }
        ComputedFields: never
        Insert: {
          employee_id: string
          end_time: string
          id?: string
          start_time: string
          weekday: number
        }
        Update: {
          employee_id?: string
          end_time?: string
          id?: string
          start_time?: string
          weekday?: number
        }
        Relationships: [
          {
            foreignKeyName: "attendance_schedules_employee_id_fkey"
            columns: ["employee_id"]
            isOneToOne: false
            referencedRelation: "attendance_employees"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          after: Json | null
          before: Json | null
          created_at: string
          device_id: string | null
          entity_id: string | null
          entity_type: string | null
          id: string
          ip: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          after?: Json | null
          before?: Json | null
          created_at?: string
          device_id?: string | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          ip?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          after?: Json | null
          before?: Json | null
          created_at?: string
          device_id?: string | null
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          ip?: string | null
        }
        Relationships: []
      }
      cash_drops: {
        Row: {
          amount_cents: number
          created_at: string
          id: string
          notes: string | null
          responsible_id: string
          session_id: string
          threshold_cents: number | null
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          created_at?: string
          id?: string
          notes?: string | null
          responsible_id: string
          session_id: string
          threshold_cents?: number | null
        }
        Update: {
          amount_cents?: number
          created_at?: string
          id?: string
          notes?: string | null
          responsible_id?: string
          session_id?: string
          threshold_cents?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "cash_drops_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "cash_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_movements: {
        Row: {
          amount_cents: number
          created_at: string
          created_by: string | null
          id: string
          method: string | null
          notes: string | null
          reference_id: string | null
          reference_type: string | null
          session_id: string
          type: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          created_at?: string
          created_by?: string | null
          id?: string
          method?: string | null
          notes?: string | null
          reference_id?: string | null
          reference_type?: string | null
          session_id: string
          type: string
        }
        Update: {
          amount_cents?: number
          created_at?: string
          created_by?: string | null
          id?: string
          method?: string | null
          notes?: string | null
          reference_id?: string | null
          reference_type?: string | null
          session_id?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_movements_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "cash_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_registers: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          location_id: string | null
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          location_id?: string | null
          name: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          location_id?: string | null
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_registers_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "inventory_locations"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_sessions: {
        Row: {
          cashier_id: string
          closed_at: string | null
          closed_by: string | null
          counted_amex_cents: number | null
          counted_card_cents: number | null
          counted_cash_cents: number | null
          counted_credit_cents: number | null
          counted_debit_cents: number | null
          counted_transfer_cents: number | null
          device_id: string | null
          difference_cents: number | null
          expected_cash_cents: number | null
          id: string
          opened_at: string
          opening_float_cents: number
          people_served: number | null
          register_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          cashier_id: string
          closed_at?: string | null
          closed_by?: string | null
          counted_amex_cents?: number | null
          counted_card_cents?: number | null
          counted_cash_cents?: number | null
          counted_credit_cents?: number | null
          counted_debit_cents?: number | null
          counted_transfer_cents?: number | null
          device_id?: string | null
          difference_cents?: number | null
          expected_cash_cents?: number | null
          id?: string
          opened_at?: string
          opening_float_cents: number
          people_served?: number | null
          register_id: string
          status?: string
        }
        Update: {
          cashier_id?: string
          closed_at?: string | null
          closed_by?: string | null
          counted_amex_cents?: number | null
          counted_card_cents?: number | null
          counted_cash_cents?: number | null
          counted_credit_cents?: number | null
          counted_debit_cents?: number | null
          counted_transfer_cents?: number | null
          device_id?: string | null
          difference_cents?: number | null
          expected_cash_cents?: number | null
          id?: string
          opened_at?: string
          opening_float_cents?: number
          people_served?: number | null
          register_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_sessions_register_id_fkey"
            columns: ["register_id"]
            isOneToOne: false
            referencedRelation: "cash_registers"
            referencedColumns: ["id"]
          },
        ]
      }
      categories: {
        Row: {
          created_at: string
          deleted_at: string | null
          hidden_online: boolean
          id: string
          name: string
          parent_id: string | null
          position: number | null
          slug: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          hidden_online?: boolean
          id?: string
          name: string
          parent_id?: string | null
          position?: number | null
          slug: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          hidden_online?: boolean
          id?: string
          name?: string
          parent_id?: string | null
          position?: number | null
          slug?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "categories_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
        ]
      }
      collections: {
        Row: {
          created_at: string
          deleted_at: string | null
          description: string | null
          ends_at: string | null
          hero_image_url: string | null
          home_image_url: string | null
          home_subtitle: string | null
          home_title: string | null
          id: string
          is_active: boolean
          name: string
          position: number | null
          slug: string
          starts_at: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          ends_at?: string | null
          hero_image_url?: string | null
          home_image_url?: string | null
          home_subtitle?: string | null
          home_title?: string | null
          id?: string
          is_active?: boolean
          name: string
          position?: number | null
          slug: string
          starts_at?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          deleted_at?: string | null
          description?: string | null
          ends_at?: string | null
          hero_image_url?: string | null
          home_image_url?: string | null
          home_subtitle?: string | null
          home_title?: string | null
          id?: string
          is_active?: boolean
          name?: string
          position?: number | null
          slug?: string
          starts_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      coupons: {
        Row: {
          active: boolean
          code: string
          created_at: string
          created_by: string | null
          description: string | null
          discount_kind: string
          discount_value: number
          id: string
          product_id: string | null
          type: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          code: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          discount_kind?: string
          discount_value: number
          id?: string
          product_id?: string | null
          type: string
        }
        Update: {
          active?: boolean
          code?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          discount_kind?: string
          discount_value?: number
          id?: string
          product_id?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "coupons_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_accounts: {
        Row: {
          balance_cents: number
          created_at: string
          customer_id: string
          id: string
          limit_cents: number
          status: string
        }
        ComputedFields: never
        Insert: {
          balance_cents?: number
          created_at?: string
          customer_id: string
          id?: string
          limit_cents?: number
          status?: string
        }
        Update: {
          balance_cents?: number
          created_at?: string
          customer_id?: string
          id?: string
          limit_cents?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_accounts_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_transactions: {
        Row: {
          account_id: string
          amount_cents: number
          cash_session_id: string | null
          created_at: string
          created_by: string | null
          due_date: string | null
          id: string
          method: string | null
          notes: string | null
          order_id: string | null
          status: string | null
          type: string
        }
        ComputedFields: never
        Insert: {
          account_id: string
          amount_cents: number
          cash_session_id?: string | null
          created_at?: string
          created_by?: string | null
          due_date?: string | null
          id?: string
          method?: string | null
          notes?: string | null
          order_id?: string | null
          status?: string | null
          type: string
        }
        Update: {
          account_id?: string
          amount_cents?: number
          cash_session_id?: string | null
          created_at?: string
          created_by?: string | null
          due_date?: string | null
          id?: string
          method?: string | null
          notes?: string | null
          order_id?: string | null
          status?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "credit_transactions_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "credit_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_transactions_cash_session_id_fkey"
            columns: ["cash_session_id"]
            isOneToOne: false
            referencedRelation: "cash_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_transactions_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_addresses: {
        Row: {
          city: string | null
          created_at: string
          customer_id: string
          ext_number: string | null
          id: string
          int_number: string | null
          is_default: boolean | null
          lat: number | null
          lng: number | null
          neighborhood: string | null
          postal_code: string | null
          references_note: string | null
          state: string | null
          street: string | null
        }
        ComputedFields: never
        Insert: {
          city?: string | null
          created_at?: string
          customer_id: string
          ext_number?: string | null
          id?: string
          int_number?: string | null
          is_default?: boolean | null
          lat?: number | null
          lng?: number | null
          neighborhood?: string | null
          postal_code?: string | null
          references_note?: string | null
          state?: string | null
          street?: string | null
        }
        Update: {
          city?: string | null
          created_at?: string
          customer_id?: string
          ext_number?: string | null
          id?: string
          int_number?: string | null
          is_default?: boolean | null
          lat?: number | null
          lng?: number | null
          neighborhood?: string | null
          postal_code?: string | null
          references_note?: string | null
          state?: string | null
          street?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customer_addresses_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_rewards: {
        Row: {
          balance_cents: number
          customer_id: string
          lifetime_earned_cents: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          balance_cents?: number
          customer_id: string
          lifetime_earned_cents?: number
          updated_at?: string
        }
        Update: {
          balance_cents?: number
          customer_id?: string
          lifetime_earned_cents?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_rewards_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: true
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          auth_user_id: string | null
          created_at: string
          deleted_at: string | null
          email: string | null
          full_name: string
          id: string
          phone: string | null
          phone_digits: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          auth_user_id?: string | null
          created_at?: string
          deleted_at?: string | null
          email?: string | null
          full_name: string
          id?: string
          phone?: string | null
          phone_digits?: never
          updated_at?: string
        }
        Update: {
          auth_user_id?: string | null
          created_at?: string
          deleted_at?: string | null
          email?: string | null
          full_name?: string
          id?: string
          phone?: string | null
          phone_digits?: never
          updated_at?: string
        }
        Relationships: []
      }
      devices: {
        Row: {
          created_at: string
          id: string
          is_active: boolean | null
          last_seen_at: string | null
          name: string
          platform: string | null
          register_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean | null
          last_seen_at?: string | null
          name: string
          platform?: string | null
          register_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean | null
          last_seen_at?: string | null
          name?: string
          platform?: string | null
          register_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "devices_register_id_fkey"
            columns: ["register_id"]
            isOneToOne: false
            referencedRelation: "cash_registers"
            referencedColumns: ["id"]
          },
        ]
      }
      expenses: {
        Row: {
          amount_cents: number
          concept: string
          created_at: string
          created_by: string | null
          id: string
          session_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          concept: string
          created_at?: string
          created_by?: string | null
          id?: string
          session_id?: string | null
        }
        Update: {
          amount_cents?: number
          concept?: string
          created_at?: string
          created_by?: string | null
          id?: string
          session_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "expenses_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "cash_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      inventory_locations: {
        Row: {
          created_at: string
          id: string
          key: string
          name: string
          type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          key: string
          name: string
          type: string
        }
        Update: {
          created_at?: string
          id?: string
          key?: string
          name?: string
          type?: string
        }
        Relationships: []
      }
      inventory_movements: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          location_id: string
          notes: string | null
          quantity: number
          reference_id: string | null
          reference_type: string | null
          type: string
          variant_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          location_id: string
          notes?: string | null
          quantity: number
          reference_id?: string | null
          reference_type?: string | null
          type: string
          variant_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          location_id?: string
          notes?: string | null
          quantity?: number
          reference_id?: string | null
          reference_type?: string | null
          type?: string
          variant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inventory_movements_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "inventory_locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "inventory_movements_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      layaway_items: {
        Row: {
          created_at: string
          id: string
          layaway_id: string
          name: string
          quantity: number
          sku: string
          total_cents: number
          unit_price_cents: number
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          layaway_id: string
          name: string
          quantity?: number
          sku: string
          total_cents: number
          unit_price_cents: number
          variant_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          layaway_id?: string
          name?: string
          quantity?: number
          sku?: string
          total_cents?: number
          unit_price_cents?: number
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "layaway_items_layaway_id_fkey"
            columns: ["layaway_id"]
            isOneToOne: false
            referencedRelation: "layaways"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "layaway_items_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      layaway_payments: {
        Row: {
          amount_cents: number
          cash_session_id: string | null
          created_at: string
          created_by: string | null
          id: string
          layaway_id: string
          method: string | null
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          cash_session_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          layaway_id: string
          method?: string | null
        }
        Update: {
          amount_cents?: number
          cash_session_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          layaway_id?: string
          method?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "layaway_payments_cash_session_id_fkey"
            columns: ["cash_session_id"]
            isOneToOne: false
            referencedRelation: "cash_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "layaway_payments_layaway_id_fkey"
            columns: ["layaway_id"]
            isOneToOne: false
            referencedRelation: "layaways"
            referencedColumns: ["id"]
          },
        ]
      }
      layaways: {
        Row: {
          created_at: string
          created_by: string | null
          customer_id: string
          due_date: string | null
          folio: string | null
          id: string
          order_id: string | null
          paid_cents: number
          status: string
          total_cents: number
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          customer_id: string
          due_date?: string | null
          folio?: string | null
          id?: string
          order_id?: string | null
          paid_cents?: number
          status?: string
          total_cents: number
          variant_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          customer_id?: string
          due_date?: string | null
          folio?: string | null
          id?: string
          order_id?: string | null
          paid_cents?: number
          status?: string
          total_cents?: number
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "layaways_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "layaways_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "layaways_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          data: Json | null
          id: string
          read_at: string | null
          target_role: string | null
          title: string
          type: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          data?: Json | null
          id?: string
          read_at?: string | null
          target_role?: string | null
          title: string
          type: string
        }
        Update: {
          body?: string | null
          created_at?: string
          data?: Json | null
          id?: string
          read_at?: string | null
          target_role?: string | null
          title?: string
          type?: string
        }
        Relationships: []
      }
      order_items: {
        Row: {
          id: string
          is_service: boolean
          name: string
          order_id: string
          quantity: number
          sku: string
          total_cents: number
          unit_price_cents: number
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          id?: string
          is_service?: boolean
          name: string
          order_id: string
          quantity: number
          sku: string
          total_cents: number
          unit_price_cents: number
          variant_id?: string | null
        }
        Update: {
          id?: string
          is_service?: boolean
          name?: string
          order_id?: string
          quantity?: number
          sku?: string
          total_cents?: number
          unit_price_cents?: number
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          cash_session_id: string | null
          channel: string
          created_at: string
          created_by: string | null
          customer_id: string | null
          deleted_at: string | null
          device_id: string | null
          discount_cents: number
          id: string
          notes: string | null
          order_number: string | null
          rewards_earned_cents: number
          rewards_redeemed_cents: number
          shipping_address_id: string | null
          shipping_cents: number
          shipping_method: string | null
          status: string
          subtotal_cents: number
          tax_cents: number
          total_cents: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          cash_session_id?: string | null
          channel: string
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          deleted_at?: string | null
          device_id?: string | null
          discount_cents?: number
          id?: string
          notes?: string | null
          order_number?: string | null
          rewards_earned_cents?: number
          rewards_redeemed_cents?: number
          shipping_address_id?: string | null
          shipping_cents?: number
          shipping_method?: string | null
          status?: string
          subtotal_cents?: number
          tax_cents?: number
          total_cents?: number
          updated_at?: string
        }
        Update: {
          cash_session_id?: string | null
          channel?: string
          created_at?: string
          created_by?: string | null
          customer_id?: string | null
          deleted_at?: string | null
          device_id?: string | null
          discount_cents?: number
          id?: string
          notes?: string | null
          order_number?: string | null
          rewards_earned_cents?: number
          rewards_redeemed_cents?: number
          shipping_address_id?: string | null
          shipping_cents?: number
          shipping_method?: string | null
          status?: string
          subtotal_cents?: number
          tax_cents?: number
          total_cents?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_shipping_address_id_fkey"
            columns: ["shipping_address_id"]
            isOneToOne: false
            referencedRelation: "customer_addresses"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount_cents: number
          created_at: string
          id: string
          method: string
          order_id: string | null
          raw: Json | null
          status: string
          stripe_charge_id: string | null
          stripe_payment_intent_id: string | null
          stripe_session_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          created_at?: string
          id?: string
          method: string
          order_id?: string | null
          raw?: Json | null
          status?: string
          stripe_charge_id?: string | null
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
        }
        Update: {
          amount_cents?: number
          created_at?: string
          id?: string
          method?: string
          order_id?: string | null
          raw?: Json | null
          status?: string
          stripe_charge_id?: string | null
          stripe_payment_intent_id?: string | null
          stripe_session_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      permissions: {
        Row: {
          description: string | null
          id: string
          key: string
        }
        ComputedFields: never
        Insert: {
          description?: string | null
          id?: string
          key: string
        }
        Update: {
          description?: string | null
          id?: string
          key?: string
        }
        Relationships: []
      }
      piercings: {
        Row: {
          batch_number: string | null
          care_email_sent_at: string | null
          created_at: string
          created_by: string | null
          customer_id: string
          deleted_at: string | null
          folio: string | null
          id: string
          month_email_sent_at: string | null
          notes: string | null
          performed_at: string
          spots: string[]
          updated_at: string
          week_email_sent_at: string | null
        }
        ComputedFields: never
        Insert: {
          batch_number?: string | null
          care_email_sent_at?: string | null
          created_at?: string
          created_by?: string | null
          customer_id: string
          deleted_at?: string | null
          folio?: string | null
          id?: string
          month_email_sent_at?: string | null
          notes?: string | null
          performed_at?: string
          spots?: string[]
          updated_at?: string
          week_email_sent_at?: string | null
        }
        Update: {
          batch_number?: string | null
          care_email_sent_at?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string
          deleted_at?: string | null
          folio?: string | null
          id?: string
          month_email_sent_at?: string | null
          notes?: string | null
          performed_at?: string
          spots?: string[]
          updated_at?: string
          week_email_sent_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "piercings_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      print_jobs: {
        Row: {
          attempts: number
          claimed_at: string | null
          created_at: string
          created_by: string | null
          doc_type: string
          error: string | null
          id: string
          label: string | null
          payload: string
          printed_at: string | null
          printer_id: string
          session_id: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          claimed_at?: string | null
          created_at?: string
          created_by?: string | null
          doc_type: string
          error?: string | null
          id?: string
          label?: string | null
          payload: string
          printed_at?: string | null
          printer_id: string
          session_id?: string | null
          status?: string
        }
        Update: {
          attempts?: number
          claimed_at?: string | null
          created_at?: string
          created_by?: string | null
          doc_type?: string
          error?: string | null
          id?: string
          label?: string | null
          payload?: string
          printed_at?: string | null
          printer_id?: string
          session_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "print_jobs_printer_id_fkey"
            columns: ["printer_id"]
            isOneToOne: false
            referencedRelation: "printers"
            referencedColumns: ["id"]
          },
        ]
      }
      printers: {
        Row: {
          created_at: string
          host: string
          id: string
          is_active: boolean
          is_default: boolean
          last_seen_at: string | null
          name: string
          port: number
          register_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          host: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          last_seen_at?: string | null
          name: string
          port?: number
          register_id?: string | null
        }
        Update: {
          created_at?: string
          host?: string
          id?: string
          is_active?: boolean
          is_default?: boolean
          last_seen_at?: string | null
          name?: string
          port?: number
          register_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "printers_register_id_fkey"
            columns: ["register_id"]
            isOneToOne: false
            referencedRelation: "cash_registers"
            referencedColumns: ["id"]
          },
        ]
      }
      product_images: {
        Row: {
          alt: string | null
          created_at: string
          id: string
          position: number | null
          product_id: string
          storage_path: string
          type: string
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          alt?: string | null
          created_at?: string
          id?: string
          position?: number | null
          product_id: string
          storage_path: string
          type?: string
          variant_id?: string | null
        }
        Update: {
          alt?: string | null
          created_at?: string
          id?: string
          position?: number | null
          product_id?: string
          storage_path?: string
          type?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "product_images_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_images_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      product_variants: {
        Row: {
          attributes: NonNullable<Json>
          barcode: string | null
          compare_at_cents: number | null
          created_at: string
          deleted_at: string | null
          id: string
          is_active: boolean
          position: number | null
          price_cents: number
          product_id: string
          sku: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attributes?: NonNullable<Json>
          barcode?: string | null
          compare_at_cents?: number | null
          created_at?: string
          deleted_at?: string | null
          id?: string
          is_active?: boolean
          position?: number | null
          price_cents: number
          product_id: string
          sku: string
          updated_at?: string
        }
        Update: {
          attributes?: NonNullable<Json>
          barcode?: string | null
          compare_at_cents?: number | null
          created_at?: string
          deleted_at?: string | null
          id?: string
          is_active?: boolean
          position?: number | null
          price_cents?: number
          product_id?: string
          sku?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_variants_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          category_id: string | null
          collection_id: string | null
          created_at: string
          created_by: string | null
          deleted_at: string | null
          hidden_online: boolean
          id: string
          is_featured: boolean
          long_description: string | null
          material: string | null
          name: string
          seo_description: string | null
          seo_title: string | null
          short_description: string | null
          sku: string | null
          slug: string
          status: string
          stone: string | null
          tags: string[] | null
          track_inventory: boolean
          updated_at: string
          weight_grams: number | null
        }
        ComputedFields: never
        Insert: {
          category_id?: string | null
          collection_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          hidden_online?: boolean
          id?: string
          is_featured?: boolean
          long_description?: string | null
          material?: string | null
          name: string
          seo_description?: string | null
          seo_title?: string | null
          short_description?: string | null
          sku?: string | null
          slug: string
          status?: string
          stone?: string | null
          tags?: string[] | null
          track_inventory?: boolean
          updated_at?: string
          weight_grams?: number | null
        }
        Update: {
          category_id?: string | null
          collection_id?: string | null
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          hidden_online?: boolean
          id?: string
          is_featured?: boolean
          long_description?: string | null
          material?: string | null
          name?: string
          seo_description?: string | null
          seo_title?: string | null
          short_description?: string | null
          sku?: string | null
          slug?: string
          status?: string
          stone?: string | null
          tags?: string[] | null
          track_inventory?: boolean
          updated_at?: string
          weight_grams?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "products_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "products_collection_id_fkey"
            columns: ["collection_id"]
            isOneToOne: false
            referencedRelation: "collections"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          created_by: string | null
          deleted_at: string | null
          employee_code: string | null
          full_name: string
          id: string
          is_active: boolean
          phone: string | null
          role_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          employee_code?: string | null
          full_name: string
          id: string
          is_active?: boolean
          phone?: string | null
          role_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          employee_code?: string | null
          full_name?: string
          id?: string
          is_active?: boolean
          phone?: string | null
          role_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
      returns: {
        Row: {
          created_at: string
          exchange_variant_id: string | null
          id: string
          order_id: string | null
          quantity: number
          reason: string | null
          refund_cents: number | null
          responsible_id: string | null
          type: string
          variant_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          exchange_variant_id?: string | null
          id?: string
          order_id?: string | null
          quantity: number
          reason?: string | null
          refund_cents?: number | null
          responsible_id?: string | null
          type: string
          variant_id?: string | null
        }
        Update: {
          created_at?: string
          exchange_variant_id?: string | null
          id?: string
          order_id?: string | null
          quantity?: number
          reason?: string | null
          refund_cents?: number | null
          responsible_id?: string | null
          type?: string
          variant_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "returns_exchange_variant_id_fkey"
            columns: ["exchange_variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "returns_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "returns_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      reward_transactions: {
        Row: {
          amount_cents: number
          channel: string | null
          created_at: string
          created_by: string | null
          customer_id: string
          expires_at: string | null
          id: string
          notes: string | null
          order_id: string | null
          type: string
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          channel?: string | null
          created_at?: string
          created_by?: string | null
          customer_id: string
          expires_at?: string | null
          id?: string
          notes?: string | null
          order_id?: string | null
          type: string
        }
        Update: {
          amount_cents?: number
          channel?: string | null
          created_at?: string
          created_by?: string | null
          customer_id?: string
          expires_at?: string | null
          id?: string
          notes?: string | null
          order_id?: string | null
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "reward_transactions_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          permission_id: string
          role_id: string
        }
        ComputedFields: never
        Insert: {
          permission_id: string
          role_id: string
        }
        Update: {
          permission_id?: string
          role_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_permission_id_fkey"
            columns: ["permission_id"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "role_permissions_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
      roles: {
        Row: {
          created_at: string
          description: string | null
          id: string
          key: string
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          key: string
          name: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          key?: string
          name?: string
        }
        Relationships: []
      }
      service_sales: {
        Row: {
          amount_cents: number
          concept: string
          created_at: string
          created_by: string | null
          description: string | null
          id: string
          order_id: string | null
        }
        ComputedFields: never
        Insert: {
          amount_cents: number
          concept: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          order_id?: string | null
        }
        Update: {
          amount_cents?: number
          concept?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          id?: string
          order_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "service_sales_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      shipments: {
        Row: {
          carrier: string | null
          created_at: string
          delivered_at: string | null
          id: string
          order_id: string
          shipped_at: string | null
          status: string
          tracking_number: string | null
        }
        ComputedFields: never
        Insert: {
          carrier?: string | null
          created_at?: string
          delivered_at?: string | null
          id?: string
          order_id: string
          shipped_at?: string | null
          status?: string
          tracking_number?: string | null
        }
        Update: {
          carrier?: string | null
          created_at?: string
          delivered_at?: string | null
          id?: string
          order_id?: string
          shipped_at?: string | null
          status?: string
          tracking_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shipments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_levels: {
        Row: {
          id: string
          location_id: string
          low_stock_threshold: number | null
          quantity: number
          reserved: number
          updated_at: string
          variant_id: string
        }
        ComputedFields: never
        Insert: {
          id?: string
          location_id: string
          low_stock_threshold?: number | null
          quantity?: number
          reserved?: number
          updated_at?: string
          variant_id: string
        }
        Update: {
          id?: string
          location_id?: string
          low_stock_threshold?: number | null
          quantity?: number
          reserved?: number
          updated_at?: string
          variant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "stock_levels_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "inventory_locations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_levels_variant_id_fkey"
            columns: ["variant_id"]
            isOneToOne: false
            referencedRelation: "product_variants"
            referencedColumns: ["id"]
          },
        ]
      }
      sync_queue: {
        Row: {
          client_created_at: string
          client_op_id: string
          created_at: string
          device_id: string | null
          error: string | null
          id: string
          operation_type: string
          payload: NonNullable<Json>
          processed_at: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          client_created_at: string
          client_op_id: string
          created_at?: string
          device_id?: string | null
          error?: string | null
          id?: string
          operation_type: string
          payload: NonNullable<Json>
          processed_at?: string | null
          status?: string
        }
        Update: {
          client_created_at?: string
          client_op_id?: string
          created_at?: string
          device_id?: string | null
          error?: string | null
          id?: string
          operation_type?: string
          payload?: NonNullable<Json>
          processed_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "sync_queue_device_id_fkey"
            columns: ["device_id"]
            isOneToOne: false
            referencedRelation: "devices"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      auth_role: { Args: Record<PropertyKey, never>; Returns: string }
      charge_credit: {
        Args: {
          p_account: string
          p_amount: number
          p_by: string
          p_due: string
          p_force?: boolean
          p_notes?: string
          p_order: string
          p_session: string
        }
        Returns: string
      }
      credit_rewards: {
        Args: {
          p_channel: string
          p_customer: string
          p_order: string
          p_subtotal_cents: number
        }
        Returns: undefined
      }
      custom_access_token_hook: { Args: { event: Json }; Returns: Json }
      decrement_stock: {
        Args: {
          p_location_key: string
          p_qty: number
          p_ref_id: string
          p_ref_type: string
          p_variant: string
        }
        Returns: undefined
      }
      expire_rewards: { Args: Record<PropertyKey, never>; Returns: number }
      has_permission: { Args: { perm: string }; Returns: boolean }
      is_staff: { Args: Record<PropertyKey, never>; Returns: boolean }
      next_layaway_folio: { Args: Record<PropertyKey, never>; Returns: string }
      next_order_number: { Args: Record<PropertyKey, never>; Returns: string }
      next_piercing_folio: { Args: Record<PropertyKey, never>; Returns: string }
      pay_credit: {
        Args: {
          p_account: string
          p_amount: number
          p_by: string
          p_method: string
          p_session: string
        }
        Returns: number
      }
      pay_layaway: {
        Args: {
          p_amount: number
          p_by: string
          p_layaway: string
          p_method: string
          p_session: string
        }
        Returns: number
      }
      pos_apply_sale: { Args: { p: Json }; Returns: Json }
      pos_sale_ticket: { Args: { p_order: string }; Returns: Json }
      redeem_rewards: {
        Args: {
          p_amount_cents: number
          p_channel: string
          p_customer: string
          p_order: string
        }
        Returns: number
      }
      release_reserved: {
        Args: { p_location_key: string; p_qty: number; p_variant: string }
        Returns: undefined
      }
      reserve_stock: {
        Args: { p_location_key: string; p_qty: number; p_variant: string }
        Returns: undefined
      }
      reverse_credit_charge: { Args: { p_order: string }; Returns: undefined }
      show_limit: { Args: Record<PropertyKey, never>; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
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
