<?php
/**
 * Gravity Forms Product Add-Ons answers as extra Orders columns.
 *
 * Aimed at the entry points the Orders query calls, `columns()` and
 * `values_for_order()`, with GFAPI and the add-on stubbed below, so a test
 * cannot pass against a helper while the real path does something else.
 *
 * What each group guards:
 * - A header never overwrites another column. The row is an associative
 *   array, so a duplicate header silently drops the column before it.
 * - Columns are keyed by form and field ID, so a renamed label still finds its
 *   answers and two forms sharing a label stay two columns.
 * - An order with two form lines joins answers in line order, and keeps an
 *   empty slot for a line that left one blank, so the columns line up.
 * - A deleted or trashed field or form drops out of the export entirely.
 * - With no product filter, no forms are offered.
 *
 * @package WooExports
 */

namespace {
	if ( ! class_exists( 'GFAPI' ) ) {
		/** Stub: forms come from $GLOBALS['_wooex_test_gf_forms'], keyed by id. */
		class GFAPI {
			public static function get_form( $form_id ) {
				return $GLOBALS['_wooex_test_gf_forms'][ (int) $form_id ] ?? false;
			}
		}
	}
	if ( ! function_exists( 'wc_gfpa' ) ) {
		function wc_gfpa() {
			return new class() {
				public function get_gravity_form_data( $product_id ) {
					return $GLOBALS['_wooex_test_gf_products'][ (int) $product_id ] ?? false;
				}
			};
		}
	}
	if ( ! function_exists( 'get_post_type' ) ) {
		function get_post_type( $id = null ) { return 'product'; }
	}
	require_once __DIR__ . '/../includes/class-wooex-data-gravity-forms.php';
}

namespace WooExports\Tests {

	if ( ! defined( 'ABSPATH' ) ) exit;

	use PHPUnit\Framework\TestCase;
	use Wooex_Data_Gravity_Forms;
	use Wooex_Report_Store;

	final class GravityFormsColumnsTest extends TestCase {

		/** Headers an Orders row already has, a subset is enough. */
		private const CORE = [ 'Order ID', 'Customer Name', 'Items', 'Order Total' ];

		protected function setUp(): void {
			Wooex_Data_Gravity_Forms::reset_cache();
			$GLOBALS['_wooex_test_gf_products'] = [];
			$GLOBALS['_wooex_test_gf_forms'] = [
				// Mirrors the Company Advertisements form on Biscuit Dev:
				// field 2 was deleted, so the ids are 1 and 3.
				3 => [
					'id'     => 3,
					'title'  => 'Company Advertisements',
					'fields' => [
						[ 'id' => 1, 'type' => 'text', 'label' => 'Company Name' ],
						[ 'id' => 3, 'type' => 'text', 'label' => 'Company Website' ],
						[ 'id' => 4, 'type' => 'submit', 'label' => null ],
					],
				],
				5 => [
					'id'     => 5,
					'title'  => 'Sponsors',
					'fields' => [
						[ 'id' => 1, 'type' => 'text', 'label' => 'Company Name' ],
						[ 'id' => 2, 'type' => 'section', 'label' => 'About you' ],
						[ 'id' => 3, 'type' => 'html', 'label' => 'Intro', 'displayOnly' => true ],
						[ 'id' => 4, 'type' => 'text', 'label' => 'Order Total' ],
						[ 'id' => 5, 'type' => 'name', 'label' => 'Contact', 'adminLabel' => 'Contact (admin)' ],
					],
				],
			];
		}

		// -----------------------------------------------------------------
		// Fields offered
		// -----------------------------------------------------------------

		public function test_layout_fields_are_not_offered(): void {
			$keys = array_column( Wooex_Data_Gravity_Forms::answer_fields( $GLOBALS['_wooex_test_gf_forms'][5] ), 'key' );
			$this->assertSame( [ '5:1', '5:4', '5:5' ], $keys, 'Section, HTML and Submit hold no answers and must not be offered.' );
		}

		public function test_admin_label_wins_over_label(): void {
			$fields = Wooex_Data_Gravity_Forms::answer_fields( $GLOBALS['_wooex_test_gf_forms'][5] );
			$this->assertSame( 'Contact (admin)', $fields[2]['label'] );
		}

		public function test_describe_forms_skips_a_deleted_form(): void {
			$forms = Wooex_Data_Gravity_Forms::describe_forms( [ 3, 99 ] );
			$this->assertSame( [ 3 ], array_column( $forms, 'id' ) );
		}

		// -----------------------------------------------------------------
		// Keys
		// -----------------------------------------------------------------

		public function test_clean_keys_keeps_order_and_drops_junk(): void {
			$this->assertSame(
				[ '3:3', '3:1', '5:4' ],
				Wooex_Data_Gravity_Forms::clean_keys( [ '3:3', 'x', '3:1', '3:3', '0:1', '3:1.3', ' 5:4 ', [ '1:1' ], '1:0' ] )
			);
		}

		public function test_a_report_saved_before_this_feature_gets_empty_lists(): void {
			$report = Wooex_Report_Store::apply_defaults( [ 'filters' => [ 'statuses' => [ 'wc-completed' ] ] ] );
			$this->assertSame( [], $report['filters']['form_fields'] );
			$this->assertSame( [], $report['filters']['form_fields_offered'] );
		}

		public function test_a_saved_selection_is_not_padded_from_defaults(): void {
			$report = Wooex_Report_Store::apply_defaults( [ 'filters' => [ 'form_fields' => [ '3:3' ] ] ] );
			$this->assertSame( [ '3:3' ], $report['filters']['form_fields'] );
		}

		// -----------------------------------------------------------------
		// Headers
		// -----------------------------------------------------------------

		public function test_header_is_the_current_label(): void {
			$cols = Wooex_Data_Gravity_Forms::columns( [ '3:1', '3:3' ], self::CORE );
			$this->assertSame( [ 'Company Name', 'Company Website' ], array_column( $cols, 'header' ) );
		}

		public function test_a_renamed_label_is_picked_up_by_id(): void {
			$GLOBALS['_wooex_test_gf_forms'][3]['fields'][0]['label'] = 'Business Name';
			$cols = Wooex_Data_Gravity_Forms::columns( [ '3:1' ], self::CORE );
			$this->assertSame( 'Business Name', $cols[0]['header'] );
		}

		public function test_two_forms_sharing_a_label_are_both_qualified(): void {
			$cols = Wooex_Data_Gravity_Forms::columns( [ '3:1', '5:1' ], self::CORE );
			$this->assertSame(
				[ 'Company Name (Company Advertisements)', 'Company Name (Sponsors)' ],
				array_column( $cols, 'header' )
			);
		}

		public function test_a_label_matching_a_core_column_never_overwrites_it(): void {
			$cols = Wooex_Data_Gravity_Forms::columns( [ '5:4' ], self::CORE );
			$this->assertSame( 'Order Total (Sponsors)', $cols[0]['header'] );
		}

		public function test_core_collision_is_case_insensitive(): void {
			$GLOBALS['_wooex_test_gf_forms'][5]['fields'][3]['label'] = 'ORDER TOTAL';
			$cols = Wooex_Data_Gravity_Forms::columns( [ '5:4' ], self::CORE );
			$this->assertNotSame( 'ORDER TOTAL', $cols[0]['header'] );
		}

		public function test_every_header_in_a_run_is_unique(): void {
			// Two fields with one label on one form: title alone cannot separate them.
			$GLOBALS['_wooex_test_gf_forms'][5]['fields'][3]['label'] = 'Company Name';
			$cols    = Wooex_Data_Gravity_Forms::columns( [ '3:1', '5:1', '5:4' ], self::CORE );
			$headers = array_merge( self::CORE, array_column( $cols, 'header' ) );
			$this->assertSame( count( $headers ), count( array_unique( array_map( 'strtolower', $headers ) ) ), implode( ' / ', $headers ) );
		}

		public function test_a_deleted_field_or_form_gets_no_column(): void {
			// 3:2 was deleted from its form, form 99 does not exist. 3:1 is the
			// positive control: without it an empty result could mean columns()
			// is simply broken.
			$cols = Wooex_Data_Gravity_Forms::columns( [ '3:2', '99:1', '3:1' ], self::CORE );
			$this->assertSame( [ 'Company Name' ], array_column( $cols, 'header' ) );
		}

		public function test_a_trashed_form_gets_no_column_and_is_not_offered(): void {
			$GLOBALS['_wooex_test_gf_forms'][5]['is_trash'] = '1';
			$cols = Wooex_Data_Gravity_Forms::columns( [ '5:1', '3:3' ], self::CORE );
			$this->assertSame( [ 'Company Website' ], array_column( $cols, 'header' ) );
			$this->assertSame( [ 3 ], array_column( Wooex_Data_Gravity_Forms::describe_forms( [ 3, 5 ] ), 'id' ) );
		}

		public function test_a_trashed_form_no_longer_qualifies_a_shared_label(): void {
			// With Sponsors trashed, Company Name is the only one left and
			// needs no form name after it.
			$GLOBALS['_wooex_test_gf_forms'][5]['is_trash'] = '1';
			$cols = Wooex_Data_Gravity_Forms::columns( [ '3:1', '5:1' ], self::CORE );
			$this->assertSame( [ 'Company Name' ], array_column( $cols, 'header' ) );
		}

		public function test_no_forms_are_offered_without_a_product_filter(): void {
			$this->assertSame( [], Wooex_Data_Gravity_Forms::forms_for_filters( [] ) );
			$this->assertSame( [], Wooex_Data_Gravity_Forms::forms_for_filters( [ 'product_ids' => [], 'product_cat_ids' => [] ] ) );
		}

		public function test_a_picked_product_offers_its_form(): void {
			$GLOBALS['_wooex_test_gf_products'] = [ 1526 => [ 'id' => 3 ] ];
			$forms = Wooex_Data_Gravity_Forms::forms_for_filters( [ 'product_ids' => [ 1526 ] ] );
			$this->assertSame( [ 3 ], array_column( $forms, 'id' ) );
		}

		public function test_nothing_ticked_means_no_columns(): void {
			$this->assertSame( [], Wooex_Data_Gravity_Forms::columns( [], self::CORE ) );
		}

		// -----------------------------------------------------------------
		// Values
		// -----------------------------------------------------------------

		public function test_one_form_line_fills_its_columns(): void {
			$order = $this->order( [
				null, // Chips: no form
				$this->history( 3, [ '1' => 'Company Test Name', '3' => 'https://companysite.com/' ] ),
			] );
			$cols = Wooex_Data_Gravity_Forms::columns( [ '3:1', '3:3' ], self::CORE );

			$this->assertSame(
				[ 'Company Name' => 'Company Test Name', 'Company Website' => 'https://companysite.com/' ],
				Wooex_Data_Gravity_Forms::values_for_order( $order, $cols )
			);
		}

		public function test_two_form_lines_join_in_line_order_and_keep_blank_slots(): void {
			$order = $this->order( [
				$this->history( 3, [ '1' => 'Acme', '3' => '' ] ),
				$this->history( 3, [ '1' => 'Bolt', '3' => 'https://bolt.test/' ] ),
			] );
			$cols = Wooex_Data_Gravity_Forms::columns( [ '3:1', '3:3' ], self::CORE );
			$vals = Wooex_Data_Gravity_Forms::values_for_order( $order, $cols );

			$this->assertSame( 'Acme | Bolt', $vals['Company Name'] );
			// The first ad left the website blank; its slot stays so the second
			// ad's website does not read as the first one's.
			$this->assertSame( ' | https://bolt.test/', $vals['Company Website'] );
		}

		public function test_an_order_without_the_form_still_has_every_column(): void {
			$cols = Wooex_Data_Gravity_Forms::columns( [ '3:1', '3:3' ], self::CORE );
			$vals = Wooex_Data_Gravity_Forms::values_for_order( $this->order( [ null ] ), $cols );
			$this->assertSame( [ 'Company Name' => '', 'Company Website' => '' ], $vals );
		}

		public function test_answers_from_another_form_do_not_leak_in(): void {
			$order = $this->order( [ $this->history( 5, [ '1' => 'Sponsor Co' ] ) ] );
			$cols  = Wooex_Data_Gravity_Forms::columns( [ '3:1' ], self::CORE );
			$this->assertSame( [ 'Company Name' => '' ], Wooex_Data_Gravity_Forms::values_for_order( $order, $cols ) );
		}

		public function test_a_deleted_form_adds_nothing_to_the_row(): void {
			$order = $this->order( [ $this->history( 99, [ '1' => 'Gone' ] ) ] );
			$cols  = Wooex_Data_Gravity_Forms::columns( [ '99:1' ], self::CORE );
			$this->assertSame( [], Wooex_Data_Gravity_Forms::values_for_order( $order, $cols ) );
		}

		public function test_multi_input_answers_are_joined_when_gf_cannot_format(): void {
			$lead = [ '5.3' => 'Lucy', '5.6' => 'Fry', '5.2' => '' ];
			$this->assertSame( 'Lucy Fry', Wooex_Data_Gravity_Forms::raw_value( $lead, 5 ) );
		}

		public function test_a_history_with_no_lead_is_skipped(): void {
			$order = $this->order( [ [ '_gravity_form_data' => [ 'id' => 3 ] ] ] );
			$cols  = Wooex_Data_Gravity_Forms::columns( [ '3:1' ], self::CORE );
			$this->assertSame( [ 'Company Name' => '' ], Wooex_Data_Gravity_Forms::values_for_order( $order, $cols ) );
		}

		// -----------------------------------------------------------------
		// Fixtures
		// -----------------------------------------------------------------

		private function history( int $form_id, array $lead ): array {
			return [
				'_gravity_form_data' => [ 'id' => $form_id ],
				'_gravity_form_lead' => $lead + [ 'form_id' => $form_id ],
			];
		}

		/** @param array<int, array|null> $histories One per line; null for a line with no form. */
		private function order( array $histories ): object {
			$items = array_map(
				static fn( $h ) => new class( $h ) {
					public function __construct( private $h ) {}
					public function get_meta( $key ) {
						return Wooex_Data_Gravity_Forms::HISTORY_KEY === $key && null !== $this->h ? $this->h : '';
					}
				},
				$histories
			);
			return new class( $items ) {
				public function __construct( private array $items ) {}
				public function get_items() { return $this->items; }
			};
		}
	}
}
