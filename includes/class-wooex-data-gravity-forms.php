<?php
/**
 * Gravity Forms Product Add-Ons: form answers as extra Orders columns.
 *
 * The add-on (woocommerce-gravityforms-product-addons) attaches a Gravity Form
 * to a product and saves the customer's answers on the order line, twice:
 *
 * - `_gravity_forms_history`, one array holding `_gravity_form_data` (with the
 *   form `id`) and `_gravity_form_lead` (the raw entry, keyed by FIELD ID).
 * - One display row per field, keyed by the field's LABEL at checkout time.
 *
 * This class reads the first. Labels get edited and two forms can share one, so
 * a column is identified by `form_id:field_id`, which neither can change. The
 * header is the field's current label, worked out at export time.
 *
 * Exports stay one row per order. An order with two form lines (two ads, say)
 * joins each column's answers with ' | ', the same separator the Items column
 * uses, in line order.
 *
 * The ticked fields travel inside the report's `filters` as `form_fields`,
 * alongside `form_fields_offered` (every field the builder showed at the last
 * save). They are not filters. They sit there because `filters` is the one
 * value every path that builds a file already carries: save, preview, preview
 * download, builder send and the scheduled run. Anywhere else would have meant
 * five new pieces of plumbing that all had to agree.
 *
 * @package WooExports
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Wooex_Data_Gravity_Forms {

	/** Order line meta the add-on writes. */
	public const HISTORY_KEY = '_gravity_forms_history';

	/** Joins answers from more than one form line. Same as the Items column. */
	public const SEPARATOR = ' | ';

	/** A column key: form id, colon, field id. Field ids only, never input ids like `4.3`. */
	public const KEY_PATTERN = '/^[1-9]\d*:[1-9]\d*$/';

	/**
	 * Field types that hold no answer. GF marks most of these `displayOnly`,
	 * but not every add-on field type sets it, so the type list is checked too.
	 */
	private const SKIP_TYPES = [ 'html', 'section', 'page', 'captcha', 'submit', 'password' ];

	/** Per-request cache of GFAPI::get_form() results. */
	private static array $form_cache = [];

	/**
	 * True when both Gravity Forms and the Product Add-Ons plugin are active.
	 * Without the add-on nothing writes `_gravity_forms_history`, so there is
	 * nothing to export even if Gravity Forms is installed.
	 */
	public static function is_available(): bool {
		return class_exists( 'GFAPI' ) && function_exists( 'wc_gfpa' );
	}

	// =====================================================================
	// Which forms an export can draw on
	// =====================================================================

	/**
	 * The forms the builder should offer for these filters, with their fields.
	 *
	 * The forms the products in the filter use (picked directly, or through a
	 * category or tag), resolved through the add-on itself so a form attached
	 * by category or tag counts. With no product filter, none: a store can
	 * have ten or more forms, and listing them all on every Orders export is
	 * noise. Jason's call, December 9, 2026.
	 *
	 * @return array<int, array{id:int,title:string,fields:array<int,array{id:int,key:string,label:string}>}>
	 */
	public static function forms_for_filters( array $filters ): array {
		if ( ! self::is_available() ) {
			return [];
		}

		$product_ids = Wooex_Data_Orders::resolve_product_filter( $filters );
		if ( null === $product_ids ) {
			return [];
		}

		return self::describe_forms( self::form_ids_for_products( $product_ids ) );
	}

	/**
	 * Forms by id, with their answer fields, skipping any that no longer exist
	 * or hold no answer fields.
	 *
	 * @param int[] $form_ids
	 * @return array<int, array{id:int,title:string,fields:array<int,array{id:int,key:string,label:string}>}>
	 */
	public static function describe_forms( array $form_ids ): array {
		if ( ! self::is_available() ) {
			return [];
		}

		$out = [];
		foreach ( $form_ids as $form_id ) {
			$form = self::get_form( $form_id );
			if ( ! $form || self::is_gone( $form ) ) {
				continue;
			}
			$fields = self::answer_fields( $form );
			if ( empty( $fields ) ) {
				continue;
			}
			$out[] = [
				'id'     => $form_id,
				'title'  => (string) ( $form['title'] ?? ( 'Form ' . $form_id ) ),
				'fields' => $fields,
			];
		}

		return $out;
	}

	/**
	 * @param int[] $product_ids May include variation ids, which carry no form of their own.
	 * @return int[]
	 */
	private static function form_ids_for_products( array $product_ids ): array {
		$ids = [];
		foreach ( $product_ids as $product_id ) {
			$product_id = (int) $product_id;
			if ( $product_id <= 0 ) {
				continue;
			}
			if ( 'product_variation' === get_post_type( $product_id ) ) {
				$product_id = (int) wp_get_post_parent_id( $product_id );
			}
			try {
				$data = wc_gfpa()->get_gravity_form_data( $product_id );
			} catch ( \Throwable $e ) {
				error_log( '[WooExports] Gravity Forms lookup failed for product ' . $product_id . ': ' . $e->getMessage() );
				continue;
			}
			$form_id = is_array( $data ) ? (int) ( $data['id'] ?? 0 ) : 0;
			if ( $form_id > 0 ) {
				$ids[ $form_id ] = $form_id;
			}
		}
		ksort( $ids );
		return array_values( $ids );
	}

	/**
	 * The fields of a form that hold an answer, in form order.
	 *
	 * @param array $form A GF form array. Fields may be GF_Field objects or arrays.
	 * @return array<int, array{id:int,key:string,label:string}>
	 */
	public static function answer_fields( array $form ): array {
		$form_id = (int) ( $form['id'] ?? 0 );
		$out     = [];

		foreach ( (array) ( $form['fields'] ?? [] ) as $field ) {
			$id    = (int) self::prop( $field, 'id' );
			$type  = (string) self::prop( $field, 'type' );
			$label = trim( (string) self::prop( $field, 'adminLabel' ) );
			if ( '' === $label ) {
				$label = trim( (string) self::prop( $field, 'label' ) );
			}

			if ( $id <= 0 || in_array( $type, self::SKIP_TYPES, true ) || self::prop( $field, 'displayOnly' ) ) {
				continue;
			}

			$out[] = [
				'id'    => $id,
				'key'   => $form_id . ':' . $id,
				'label' => '' !== $label ? $label : 'Field ' . $id,
			];
		}

		return $out;
	}

	// =====================================================================
	// Columns for one export run
	// =====================================================================

	/**
	 * Keep only well-formed, unique column keys, in the order given.
	 *
	 * @param mixed $raw
	 * @return string[]
	 */
	public static function clean_keys( $raw ): array {
		$out = [];
		foreach ( (array) $raw as $key ) {
			if ( ! is_scalar( $key ) ) {
				continue;
			}
			$key = trim( (string) $key );
			if ( preg_match( self::KEY_PATTERN, $key ) ) {
				$out[ $key ] = $key;
			}
		}
		return array_values( $out );
	}

	/**
	 * Resolve the ticked keys to columns for one run, reading each form once.
	 *
	 * @param string[] $keys     From `filters['form_fields']`.
	 * @param string[] $reserved Headers already in the row, which a form column must not overwrite.
	 * @return array<int, array{key:string,form_id:int,field_id:int,header:string}>
	 */
	public static function columns( array $keys, array $reserved ): array {
		$keys = self::clean_keys( $keys );
		if ( empty( $keys ) || ! self::is_available() ) {
			return [];
		}

		$forms = [];
		foreach ( $keys as $key ) {
			$form_id = (int) strtok( $key, ':' );
			if ( ! array_key_exists( $form_id, $forms ) ) {
				$forms[ $form_id ] = self::get_form( $form_id );
			}
		}

		return self::build_columns( $keys, $forms, $reserved );
	}

	/**
	 * The pure half of columns(): keys plus form arrays in, headers out.
	 *
	 * A header is the field's label. Where that would collide, with a core
	 * column or with another ticked field, the form's title is added in
	 * brackets, and if that still collides the field id is added too. A
	 * collision cannot be allowed through: the row is an associative array, so
	 * a duplicate header silently overwrites the column before it.
	 *
	 * A field deleted from its form, or a form deleted or in the trash, drops
	 * out of the export. Its answers are still on the orders, but a column
	 * nobody can find in Gravity Forms any more is noise. Jason's call,
	 * December 9, 2026, reversing the first build, which kept them under a
	 * "Form 3 field 2" header.
	 *
	 * @param string[]                $keys
	 * @param array<int, array|false> $forms    form id => GF form array, or false if gone.
	 * @param string[]                $reserved
	 * @return array<int, array{key:string,form_id:int,field_id:int,header:string}>
	 */
	public static function build_columns( array $keys, array $forms, array $reserved ): array {
		$draft = [];
		foreach ( self::clean_keys( $keys ) as $key ) {
			[ $form_id, $field_id ] = array_map( 'intval', explode( ':', $key ) );

			$form  = $forms[ $form_id ] ?? false;
			$label = null;
			if ( is_array( $form ) && ! self::is_gone( $form ) ) {
				foreach ( self::answer_fields( $form ) as $field ) {
					if ( $field['id'] === $field_id ) {
						$label = $field['label'];
						break;
					}
				}
			}
			if ( null === $label ) {
				continue; // Field or form deleted: no column.
			}
			$title = trim( (string) ( $form['title'] ?? '' ) );

			$draft[] = [
				'key'      => $key,
				'form_id'  => $form_id,
				'field_id' => $field_id,
				'label'    => $label,
				'title'    => '' !== $title ? $title : 'Form ' . $form_id,
			];
		}

		$lower = static fn( string $s ): string => function_exists( 'mb_strtolower' ) ? mb_strtolower( $s ) : strtolower( $s );

		// Count how many columns want each bare label, so every one of a
		// clashing pair is qualified, not only the second.
		$label_count = [];
		foreach ( $draft as $col ) {
			$k                 = $lower( $col['label'] );
			$label_count[ $k ] = ( $label_count[ $k ] ?? 0 ) + 1;
		}

		$taken = [];
		foreach ( $reserved as $r ) {
			$taken[ $lower( (string) $r ) ] = true;
		}

		$out = [];
		foreach ( $draft as $col ) {
			$header = $col['label'];
			if ( isset( $taken[ $lower( $header ) ] ) || $label_count[ $lower( $header ) ] > 1 ) {
				$header = sprintf( '%s (%s)', $col['label'], $col['title'] );
			}
			if ( isset( $taken[ $lower( $header ) ] ) ) {
				$header = sprintf( '%s (%s, field %d)', $col['label'], $col['title'], $col['field_id'] );
			}
			$taken[ $lower( $header ) ] = true;

			$out[] = [
				'key'      => $col['key'],
				'form_id'  => $col['form_id'],
				'field_id' => $col['field_id'],
				'header'   => $header,
			];
		}

		return $out;
	}

	// =====================================================================
	// Values for one order
	// =====================================================================

	/**
	 * The form columns for one order, as header => cell.
	 *
	 * Every column is present on every row, blank where the order has no
	 * answer, so all rows share one header set and the blank placeholder fills
	 * the gaps like any other empty cell.
	 *
	 * @param \WC_Order $order
	 * @param array     $columns From columns().
	 * @return array<string,string>
	 */
	public static function values_for_order( $order, array $columns ): array {
		if ( empty( $columns ) ) {
			return [];
		}

		$histories = [];
		foreach ( $order->get_items() as $item ) {
			$history = $item->get_meta( self::HISTORY_KEY );
			if ( is_array( $history ) ) {
				$histories[] = $history;
			}
		}

		return self::collect_values( $histories, $columns, [ self::class, 'display_value' ] );
	}

	/**
	 * The pure half of values_for_order(): line histories in, cells out.
	 *
	 * @param array[]  $histories One `_gravity_forms_history` array per order line, in line order.
	 * @param array    $columns   From columns().
	 * @param callable $display   ( array $form, int $field_id, array $lead ): string
	 * @return array<string,string>
	 */
	public static function collect_values( array $histories, array $columns, callable $display ): array {
		$cells = [];
		foreach ( $columns as $col ) {
			$cells[ $col['header'] ] = [];
		}

		foreach ( $histories as $history ) {
			$form_id = (int) ( $history['_gravity_form_data']['id'] ?? 0 );
			$lead    = $history['_gravity_form_lead'] ?? null;
			if ( $form_id <= 0 || ! is_array( $lead ) ) {
				continue;
			}

			$form = null;
			foreach ( $columns as $col ) {
				if ( $col['form_id'] !== $form_id ) {
					continue;
				}
				if ( null === $form ) {
					$form = self::get_form( $form_id ) ?: [ 'id' => $form_id, 'fields' => [] ];
				}
				try {
					$value = (string) $display( $form, $col['field_id'], $lead );
				} catch ( \Throwable $e ) {
					$value = self::raw_value( $lead, $col['field_id'] );
				}
				$value = trim( $value );
				// An answer left blank on one ad is still a slot, so the
				// columns of a two-ad order line up: "A |  | C" not "A | C".
				$cells[ $col['header'] ][] = $value;
			}
		}

		$out = [];
		foreach ( $cells as $header => $values ) {
			$out[ $header ] = '' === implode( '', $values ) ? '' : implode( self::SEPARATOR, $values );
		}
		return $out;
	}

	/**
	 * One answer as readable text, formatted by Gravity Forms itself so a
	 * checkbox, name, list or product field reads the way GF shows it.
	 *
	 * Addresses go on one line, which is how the add-on writes them on the
	 * order screen. A file upload comes out as its URL. Anything GF cannot
	 * format falls back to the raw stored value.
	 */
	public static function display_value( array $form, int $field_id, array $lead ): string {
		$field = null;
		foreach ( (array) ( $form['fields'] ?? [] ) as $f ) {
			if ( (int) self::prop( $f, 'id' ) === $field_id ) {
				$field = $f;
				break;
			}
		}

		if ( ! is_object( $field ) || ! class_exists( 'GFCommon' ) || ! class_exists( 'GFFormsModel' ) ) {
			return self::raw_value( $lead, $field_id );
		}

		$value = GFFormsModel::get_lead_field_value( $lead, $field );

		if ( 'address' === ( $field->type ?? '' ) && is_array( $value ) ) {
			return implode( ', ', array_filter( array_map( 'trim', array_map( 'strval', $value ) ), 'strlen' ) );
		}

		$currency = (string) ( $lead['currency'] ?? '' );
		$text     = GFCommon::get_lead_field_display( $field, $value, $currency, true, 'text', 'email' );
		$text     = html_entity_decode( wp_strip_all_tags( (string) $text ), ENT_QUOTES, 'UTF-8' );

		return trim( $text );
	}

	/**
	 * The stored value with no formatting. Multi-input fields keep their
	 * answers under `5.3`, `5.6` and so on, which are joined with spaces.
	 */
	public static function raw_value( array $lead, int $field_id ): string {
		if ( isset( $lead[ (string) $field_id ] ) && is_scalar( $lead[ (string) $field_id ] ) ) {
			return (string) $lead[ (string) $field_id ];
		}

		$parts  = [];
		$prefix = $field_id . '.';
		foreach ( $lead as $k => $v ) {
			if ( str_starts_with( (string) $k, $prefix ) && is_scalar( $v ) && '' !== trim( (string) $v ) ) {
				$parts[] = trim( (string) $v );
			}
		}
		return implode( ' ', $parts );
	}

	// =====================================================================
	// Helpers
	// =====================================================================

	/** @return array|false */
	private static function get_form( int $form_id ) {
		if ( ! array_key_exists( $form_id, self::$form_cache ) ) {
			$form = class_exists( 'GFAPI' ) ? GFAPI::get_form( $form_id ) : false;
			self::$form_cache[ $form_id ] = is_array( $form ) ? $form : false;
		}
		return self::$form_cache[ $form_id ];
	}

	/**
	 * A form in Gravity Forms' trash. GFAPI::get_form() still returns it, with
	 * `is_trash` set, so a trashed form would otherwise look alive.
	 */
	private static function is_gone( array $form ): bool {
		return ! empty( $form['is_trash'] );
	}

	/** Tests only. */
	public static function reset_cache(): void {
		self::$form_cache = [];
	}

	/** Read a property from a GF_Field object or a plain field array. */
	private static function prop( $field, string $name ) {
		if ( is_object( $field ) ) {
			return $field->$name ?? null;
		}
		return is_array( $field ) ? ( $field[ $name ] ?? null ) : null;
	}
}
