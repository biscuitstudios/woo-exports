<?php
/**
 * CSV round-trip checks.
 *
 * @package WooExports
 */

namespace WooExports\Tests;

if ( ! defined( 'ABSPATH' ) ) exit;

use PHPUnit\Framework\TestCase;
use ReflectionMethod;
use Wooex_Exporter;

final class CsvWriterTest extends TestCase {

	public function test_backslash_before_quote_does_not_split_a_cell(): void {
		$path = tempnam( sys_get_temp_dir(), 'wooex-' );
		$row  = [ 'Product' => 'Print \"blue, large\"', 'Quantity' => '2' ];

		try {
			$writer = new ReflectionMethod( Wooex_Exporter::class, 'write_csv' );
			$this->assertTrue( $writer->invoke( null, [ $row ], $path ) );
			$lines = file( $path, FILE_IGNORE_NEW_LINES );
			$this->assertSame( "\xEF\xBB\xBFProduct,Quantity", $lines[0] );
			$this->assertSame( array_values( $row ), str_getcsv( $lines[1], ',', '"', '' ) );
		} finally {
			unlink( $path );
		}
	}
}
