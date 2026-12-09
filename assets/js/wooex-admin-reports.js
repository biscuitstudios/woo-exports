( function ( $ ) {
	'use strict';

	if ( 'undefined' === typeof window.wooexAdmin ) {
		return;
	}

	var W = window.wooexAdmin;

	/**
	 * The version of THIS file.
	 *
	 * Kept in step with WOOEX_VERSION by tests/AssetVersionTest.php, not by
	 * memory. Its purpose is the comparison in the boot block: PHP localizes
	 * the version it thinks it is serving, and if a browser, page cache or CDN
	 * hands back an older copy of this script, the mismatch says so instead of
	 * the page quietly doing nothing.
	 *
	 * A stale copy of this file cannot report on itself, so this only helps
	 * from the release after it lands. That is still every release after this
	 * one.
	 */
	var SCRIPT_VERSION = '0.19.0';

	// Filter sections each report type should show.
	var FILTERS_PER_TYPE = {
		products:  [ 'cats', 'tags' ],
		orders:    [ 'dates', 'statuses', 'customers', 'products', 'cats', 'tags', 'parents', 'form-fields' ],
		customers: [ 'dates', 'statuses', 'customers' ],
		attendees: [ 'dates', 'statuses', 'customers', 'products', 'cats', 'tags', 'parents' ],
	};

	// =====================================================================
	// selectWoo init
	// =====================================================================

	function initLocal( $el ) {
		var fn = $.fn.selectWoo || $.fn.select2;
		if ( ! $el.length || ! fn ) return;
		if ( $el.data( 'select2' ) ) return;
		fn.call( $el, {
			multiple:    true,
			placeholder: $el.data( 'placeholder' ) || 'Select…',
			allowClear:  true,
			width:       '100%',
		} );
	}

	function initAjax( $el, action, security ) {
		var fn = $.fn.selectWoo || $.fn.select2;
		if ( ! $el.length || ! fn ) return;
		if ( $el.data( 'select2' ) ) return;
		fn.call( $el, {
			multiple: true,
			placeholder: $el.data( 'placeholder' ) || 'Type at least 3 characters…',
			minimumInputLength: 3,
			allowClear: true,
			width: '100%',
			ajax: {
				url: W.ajax_url,
				dataType: 'json',
				delay: 250,
				cache: true,
				data: function ( params ) {
					return { action: action, security: security, term: params.term };
				},
				processResults: function ( data ) {
					if ( data && Array.isArray( data.results ) ) return { results: data.results };
					var out = [];
					if ( data && 'object' === typeof data ) {
						Object.keys( data ).forEach( function ( id ) {
							out.push( { id: id, text: data[ id ] } );
						} );
					}
					return { results: out };
				},
			},
		} );
	}

	// =====================================================================
	// Flash notices
	// =====================================================================

	function flash( type, message ) {
		var $area = $( '.wooex-notice-area' );
		var cls   = 'success' === type ? 'notice-success' : 'notice-error';
		var $n    = $( '<div class="notice ' + cls + ' is-dismissible"><p></p></div>' );
		$n.find( 'p' ).text( message );
		$area.append( $n );
		if ( 'success' === type ) {
			autoDismiss( $n );
		}
	}

	function autoDismiss( $n ) {
		setTimeout( function () {
			$n.fadeOut( 400, function () { $( this ).remove(); } );
		}, 5000 );
	}

	// Module scope: the builder, the email dialog and the review pane all put
	// server-supplied text through .html(), and one copy means one place where
	// the escaping can be wrong.
	function escapeHtml( s ) {
		return String( s ).replace( /[&<>"']/g, function ( c ) {
			return { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ c ];
		} );
	}

	// =====================================================================
	// EMAIL EXPORT DIALOG — shared by the list page and the builder
	// =====================================================================

	// The two surfaces mean different things by "this export", so the dialog
	// holds no opinion about where the data comes from. Each opener hands it a
	// `source` and a `payload()` that builds the rest of the request. That is
	// also what keeps the builder's send on the same window as the preview
	// above it, without the dialog needing to know a window exists.
	var emailDialog = null;

	/**
	 * Both Email Export openers went through a bare early return, which is the
	 * shape of a report that names a hazard and does not guard it: the click did
	 * nothing, no error, nothing in the console, and no way to tell that from a
	 * handler that never bound. Say what happened instead.
	 */
	function emailDialogReady() {
		if ( emailDialog ) {
			return true;
		}
		var msg = 'The Email Export dialog is missing from this page. '
			+ 'Reload with a hard refresh, and clear the site and CDN cache if it persists.';
		flash( 'error', msg );
		if ( window.console && window.console.error ) {
			window.console.error( '[WooExports] ' + msg
				+ ' (#wooex-email-dialog was not found in the DOM.)' );
		}
		return false;
	}

	function initEmailDialog() {
		var $dlg = $( '#wooex-email-dialog' );
		if ( ! $dlg.length ) {
			return null;
		}

		var dlg      = $dlg[0];
		var $title   = $dlg.find( '.wooex-dialog-title' );
		var $summary = $dlg.find( '.wooex-dialog-summary' );
		var $recips  = $dlg.find( '.wooex-dialog-recipients' );
		var $err     = $dlg.find( '.wooex-dialog-error' );
		var $send    = $dlg.find( '.wooex-dialog-send' );

		var current    = null;
		var openToken  = 0;   // guards a late prefill landing in a later dialog
		var prefilled  = '';  // what open() put in the field, to detect typing

		function showError( msg ) {
			$err.html( '<p>' + escapeHtml( msg ) + '</p>' ).show();
		}

		function close() {
			current = null;
			if ( dlg.close ) {
				dlg.close();
			} else {
				dlg.removeAttribute( 'open' );
			}
			$dlg.removeClass( 'is-fallback-open' );
		}

		function open( opts ) {
			current   = opts;
			openToken = openToken + 1;

			var initial = opts.recipients || W.current_user_email || '';
			prefilled   = initial;

			$title.text( opts.title || 'Email Export' );
			$summary.text( opts.summary || '' ).toggle( !! opts.summary );
			$recips.val( initial );
			$err.hide().empty();
			$send.prop( 'disabled', false ).text( 'Send Export' );

			// showModal gives the backdrop, focus trap and Esc handling. The
			// fallback is for a browser without it and only has to be usable.
			if ( dlg.showModal ) {
				dlg.showModal();
			} else {
				dlg.setAttribute( 'open', '' );
				$dlg.addClass( 'is-fallback-open' );
			}

			$recips.trigger( 'focus' );
			return openToken;
		}

		// Late-arriving saved recipients. Only replaces the field when nothing
		// has been typed into it, and only for the dialog that asked.
		function prefill( token, value ) {
			if ( token !== openToken || ! current ) { return; }
			if ( $recips.val() !== prefilled ) { return; }
			prefilled = value;
			$recips.val( value );
		}

		$dlg.on( 'click', '.wooex-dialog-cancel', close );

		// Native Esc fires `cancel`; clear state so a reopen starts clean.
		$dlg.on( 'cancel', function () {
			current = null;
		} );

		// Click on the backdrop. The dialog element's own box is the card, so a
		// click whose target IS the dialog landed outside it.
		$dlg.on( 'click', function ( e ) {
			if ( e.target === dlg ) { close(); }
		} );

		$dlg.on( 'click', '.wooex-dialog-send', function () {
			if ( ! current ) { return; }

			$err.hide().empty();

			var raw = ( $recips.val() || '' ).trim();
			if ( ! raw ) {
				showError( W.i18n.send_recipients_required );
				return;
			}

			var emails  = raw.split( /[\s,;]+/ ).filter( Boolean );
			var emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
			for ( var i = 0; i < emails.length; i++ ) {
				if ( ! emailRe.test( emails[ i ] ) ) {
					showError( W.i18n.invalid_email );
					return;
				}
			}

			var max = parseInt( W.max_recipients, 10 ) || 10;
			if ( emails.length > max ) {
				showError( String( W.i18n.send_too_many ).replace( '%d', max ) );
				return;
			}

			var payload = $.extend(
				{
					action:      'wooex_send_export',
					_ajax_nonce: W.nonce,
					source:      current.source,
					recipients:  raw,
				},
				current.payload ? current.payload() : {}
			);

			$send.prop( 'disabled', true ).text( W.i18n.sending );

			$.post( W.ajax_url, payload )
				.done( function ( res ) {
					if ( res && res.success ) {
						// Close first: the toast area is a normal fixed element,
						// so it would render behind the modal's backdrop.
						close();
						flash( 'success', ( res.data && res.data.message ) || 'Export emailed.' );
						return;
					}
					showError( ( res && res.data && res.data.message ) || 'Send failed.' );
				} )
				.fail( function ( xhr ) {
					var msg = 'Network error.';
					var parsed = xhr && xhr.responseJSON ? xhr.responseJSON : null;
					if ( parsed && parsed.data && parsed.data.message ) {
						msg = parsed.data.message;
					} else if ( xhr && 0 === xhr.status ) {
						msg = 'Request timed out. Try a narrower date range.';
					} else if ( xhr && xhr.status >= 500 ) {
						msg = 'Server error — check the PHP error log for [WooExports] entries.';
					}
					showError( msg );
				} )
				.always( function () {
					$send.prop( 'disabled', false ).text( 'Send Export' );
				} );
		} );

		return { open: open, prefill: prefill, close: close };
	}

	// =====================================================================
	// LIST PAGE
	// =====================================================================

	function initListPage() {
		// "Select all" header checkbox toggles every row checkbox.
		$( document ).on( 'change', '#wooex-cb-select-all', function () {
			$( '.wooex-table input[type="checkbox"][name="report[]"]' ).prop( 'checked', this.checked );
		} );

		// Row meatball menu — toggle on button click, close on outside click / Esc.
		// The menu uses position:fixed so it can escape the table scroller's
		// overflow clipping; we anchor it to the button via getBoundingClientRect.
		$( document ).on( 'click', '.wooex-rowmenu-toggle', function ( e ) {
			e.stopPropagation();
			var $btn  = $( this );
			var $menu = $btn.next( '.wooex-rowmenu-list' );
			var open  = ! $menu.prop( 'hidden' );
			closeAllRowMenus();
			if ( ! open ) {
				positionRowMenu( $btn, $menu );
				$menu.prop( 'hidden', false );
				$btn.attr( 'aria-expanded', 'true' );
				$btn.parent().attr( 'aria-expanded', 'true' );
			}
		} );
		$( document ).on( 'click', '.wooex-rowmenu-list a', closeAllRowMenus );
		$( document ).on( 'click', closeAllRowMenus );
		$( document ).on( 'keydown', function ( e ) {
			if ( e.key === 'Escape' ) closeAllRowMenus();
		} );
		// Fixed-position menus don't track page/table scroll — close them so
		// they don't drift away from their button.
		$( window ).on( 'scroll resize', closeAllRowMenus );
		$( document ).on( 'scroll', '.wooex-table-scroller', closeAllRowMenus );

		function positionRowMenu( $btn, $menu ) {
			var rect = $btn[0].getBoundingClientRect();
			$menu.css( {
				top:   ( rect.bottom + 4 ) + 'px',
				right: ( window.innerWidth - rect.right ) + 'px',
				left:  'auto',
			} );
		}

		function closeAllRowMenus() {
			$( '.wooex-rowmenu-list' ).prop( 'hidden', true );
			$( '.wooex-rowmenu-toggle' ).attr( 'aria-expanded', 'false' );
			$( '.wooex-rowmenu' ).attr( 'aria-expanded', 'false' );
		}

		// Email Export (row action). Generates the saved report against the
		// clock right now — the same window Download and Run Now produce.
		$( document ).on( 'click', '.wooex-email-export-action', function ( e ) {
			e.preventDefault();
			if ( ! emailDialogReady() ) { return; }

			var $a  = $( this );
			var id  = String( $a.data( 'report-id' ) || '' );
			var name = String( $a.data( 'report-name' ) || '' );

			var token = emailDialog.open( {
				source:  'saved',
				title:   'Email Export',
				summary: name
					? '\u201C' + name + '\u201D will be generated from live data now and emailed as an attachment.'
					: 'This export will be generated from live data now and emailed as an attachment.',
				payload: function () { return { id: id }; },
			} );

			// Prefill with the report's own recipients, fetched rather than
			// printed into every row's markup — the list would otherwise carry
			// every client's address in the page source.
			$.post( W.ajax_url, {
				action:      'wooex_get_report',
				_ajax_nonce: W.nonce,
				id:          id,
			} ).done( function ( res ) {
				if ( res && res.success && res.data && res.data.recipients_text ) {
					emailDialog.prefill( token, res.data.recipients_text );
				}
			} );
		} );

		// Run Now (row hover action) — synchronous run + flash, then reload.
		$( document ).on( 'click', '.wooex-run-now-action', function ( e ) {
			e.preventDefault();
			var $a = $( this );
			if ( $a.data( 'pending' ) ) return;
			$a.data( 'pending', true ).text( W.i18n.running );

			var id = $a.data( 'report-id' );
			$.post( W.ajax_url, { action: 'wooex_run_now', _ajax_nonce: W.nonce, id: id } )
				.done( function ( res ) {
					if ( res && res.success ) {
						var msg = 'Run complete (' + res.data.status + ')'
							+ ( res.data.message ? ': ' + res.data.message : '' );
						sessionStorage.setItem( 'wooex_flash', JSON.stringify( {
							type: 'success' === res.data.status ? 'success' : 'error',
							message: msg,
						} ) );
					} else {
						sessionStorage.setItem( 'wooex_flash', JSON.stringify( {
							type: 'error',
							message: ( res && res.data && res.data.message ) || 'Run failed.',
						} ) );
					}
					window.location.reload();
				} )
				.fail( function () {
					flash( 'error', 'Network error.' );
					$a.data( 'pending', false ).text( 'Run Now' );
				} );
		} );

		// Active toggle — AJAX then reload so the row's schedule/next-run cells reflect new state.
		$( document ).on( 'change', '.wooex-toggle-active', function () {
			var $cb    = $( this );
			var id     = $cb.data( 'report-id' );
			var active = $cb.is( ':checked' ) ? 1 : 0;

			$cb.prop( 'disabled', true );
			$.post( W.ajax_url, {
				action:      'wooex_toggle_active',
				_ajax_nonce: W.nonce,
				id:          id,
				active:      active,
			} )
				.done( function ( res ) {
					if ( res && res.success ) {
						window.location.reload();
					} else {
						$cb.prop( 'checked', ! active ).prop( 'disabled', false );
					}
				} )
				.fail( function () {
					$cb.prop( 'checked', ! active ).prop( 'disabled', false );
				} );
		} );

		// Cross-reload flash messages (from Run Now).
		var pending = sessionStorage.getItem( 'wooex_flash' );
		if ( pending ) {
			sessionStorage.removeItem( 'wooex_flash' );
			try {
				var f = JSON.parse( pending );
				flash( f.type || 'success', f.message || '' );
			} catch ( e ) {}
		}
	}

	// =====================================================================
	// BUILDER PAGE
	// =====================================================================

	function initBuilderPage() {
		var $f    = $( '#wooex-report-form' );
		var $err  = $f.find( '.wooex-form-error' );

		initLocal( $( '#wooex-field-statuses' ) );
		initLocal( $( '#wooex-field-product-cat-ids' ) );
		initLocal( $( '#wooex-field-product-tag-ids' ) );
		initAjax( $( '#wooex-field-customer-ids' ), 'wooex_search_customers', W.nonce_war );
		initAjax( $( '#wooex-field-product-ids' ), 'wooex_search_products', W.nonce_war );
		initAjax( $( '#wooex-field-parent-post-ids' ), 'wooex_search_parent_posts', W.nonce_war );

		function updateFilterVisibility() {
			var type = $f.find( 'select[name="type"]' ).val();
			var allowed = FILTERS_PER_TYPE[ type ] || [];
			$f.find( '[data-filter]' ).each( function () {
				var key = $( this ).data( 'filter' );
				// Form Fields also depends on whether the add-on is active,
				// which only the endpoint knows. It has its own toggle.
				if ( 'form-fields' === key ) { return; }
				$( this ).toggle( allowed.indexOf( key ) !== -1 );
			} );
			updateFormFieldsVisibility();
			// Hide the cats+tags row wrapper when both children are hidden.
			$f.find( '[data-filter-pair="cats-tags"]' ).each( function () {
				var anyVisible = allowed.indexOf( 'cats' ) !== -1 || allowed.indexOf( 'tags' ) !== -1;
				$( this ).toggle( anyVisible );
			} );
		}

		function updateCustomDates() {
			var v = $( '#wooex-field-date-range' ).val();
			$f.find( '.wooex-custom-dates' ).css( 'display', 'custom' === v ? 'inline-flex' : 'none' );
		}

		// Week, month and year ranges always run midnight to midnight, so the
		// boundary control is hidden for them rather than left sitting there
		// doing nothing. The value stays in the form while hidden, so switching
		// away and back does not lose what was set.
		function updateDayStart() {
			var v      = $( '#wooex-field-date-range' ).val();
			var ranges = W.day_start_ranges || [];
			var show   = $.inArray( v, ranges ) !== -1;
			$f.find( '.wooex-day-start-col, .wooex-day-start-help' ).toggle( show );
		}

		// The resolved-window note stays server-side, because working out what
		// "Yesterday at 19:00" means involves the site timezone, DST and
		// start_of_week. Reimplementing that here would give a second answer free
		// to drift from the one the export actually uses. So rather than
		// recomputing it in the browser, or marking it stale until the next save,
		// we ask PHP again on every change.
		var rangeNoteTimer = null;
		var rangeNoteReq   = null;

		function refreshRangeNote() {
			var $note = $f.find( '.wooex-range-note' );
			if ( ! $note.length ) { return; }

			$note.addClass( 'is-refreshing' );
			clearTimeout( rangeNoteTimer );

			// Debounced, and the in-flight request is aborted rather than left to
			// land. Without the abort a slow earlier response can arrive after a
			// fast later one and overwrite the newer answer.
			rangeNoteTimer = setTimeout( function () {
				if ( rangeNoteReq ) { rangeNoteReq.abort(); }

				rangeNoteReq = $.post( W.ajax_url, {
					action:      'wooex_resolve_range',
					_ajax_nonce: W.nonce,
					active:      isScheduled() ? 1 : 0,
					filters:     collectFilters(),
					schedule:    collectSchedule(),
				} )
					.done( function ( res ) {
						if ( ! res || ! res.success ) {
							$note.show().html( escapeHtml( W.i18n.range_note_error ) );
							return;
						}
						// All Time has no window to describe, so the note goes away
						// rather than sitting there empty.
						if ( ! res.data.range ) {
							$note.hide().empty();
							return;
						}
						$note.show().html(
							escapeHtml( res.data.intro ) + ': <strong>'
							+ escapeHtml( res.data.range ) + '</strong>'
						);
					} )
					.fail( function ( xhr, status ) {
						if ( 'abort' === status ) { return; }
						$note.show().html( escapeHtml( W.i18n.range_note_error ) );
					} )
					.always( function () {
						$note.removeClass( 'is-refreshing' );
					} );
			}, 250 );
		}

		function updateScheduleFields() {
			var freq = $( '#wooex-field-frequency' ).val();
			$f.find( '.wooex-field-weekly' ).toggle( 'weekly' === freq );
			$f.find( '.wooex-field-monthly' ).toggle( 'monthly' === freq );
		}

		function updateScheduleGate() {
			var active = $( '#wooex-field-active' ).is( ':checked' );
			var $gated = $f.find( '.wooex-schedule-gated' );
			$gated.toggleClass( 'wooex-disabled', ! active );
			$gated.find( 'input, select, textarea' ).prop( 'disabled', ! active );
		}

		// ============================================================
		// Form Fields: Gravity Forms answers as extra Orders columns
		// ============================================================
		//
		// The list is fetched from PHP, which asks the Product Add-Ons plugin
		// which form each product uses. It is fetched again whenever the
		// product, category or tag filter changes, because those decide which
		// forms are in play.
		//
		// The selection lives in `formSelected`, not in the checkboxes, so it
		// survives a re-render and is still sent on save while a fetch is in
		// flight or when the add-on is not active on this site. Reading it from
		// the DOM instead would save an empty list in both cases and untick
		// every field without anyone choosing that.
		var $ff           = $f.find( '.wooex-form-fields' );
		var $ffList       = $ff.find( '.wooex-form-fields-list' );
		var formSelected  = parseKeys( $ff.attr( 'data-selected' ) );
		var formOffered   = parseKeys( $ff.attr( 'data-offered' ) );
		var formRendered  = null; // keys on screen; null until the first fetch lands
		var formSeen      = {};   // keys this page has shown at least once
		var formAvailable = false;
		var formCount     = 0;    // forms in the last answer from PHP
		var formTimer     = null;

		// Preview state the Form Fields boxes need. Declared here, above the
		// box handler that reads them; the preview code further down sets them.
		var previewShown      = false; // a successful preview is on screen
		var previewRerunTimer = null;
		var previewXhr        = null;
		var formReq       = null;

		function parseKeys( raw ) {
			try {
				var v = JSON.parse( raw || '[]' );
				return Array.isArray( v ) ? v.map( String ) : [];
			} catch ( e ) {
				return [];
			}
		}

		function isOrdersType() {
			return 'orders' === $f.find( 'select[name="type"]' ).val();
		}

		// Shown only once the export is narrowed to some products (picked
		// directly, or by category or tag), or when it already has fields
		// checked. A store can have ten or more forms, so listing every one on
		// every Orders export would bury the rest of the builder.
		function hasProductFilter() {
			return collectArray( 'product_ids' ).length > 0
				|| collectArray( 'product_cat_ids' ).length > 0
				|| collectArray( 'product_tag_ids' ).length > 0;
		}

		function updateFormFieldsVisibility() {
			$ff.toggle( formAvailable && isOrdersType() && ( formCount > 0 || hasProductFilter() ) );
		}

		function loadFormFields() {
			clearTimeout( formTimer );
			formTimer = setTimeout( function () {
				if ( formReq ) { formReq.abort(); }
				$ff.addClass( 'is-refreshing' );
				formReq = $.post( W.ajax_url, {
					action:      'wooex_form_fields',
					_ajax_nonce: W.nonce,
					filters:     collectFilters(),
				} )
					.done( function ( res ) {
						if ( ! res || ! res.success ) {
							$ffList.html( '<p class="wooex-form-fields-empty">Could not load the form fields.</p>' );
							return;
						}
						formAvailable = !! res.data.available;
						// Without the add-on there is nothing to render, and
						// rendering an empty list would mark every saved key
						// as gone. Leave the selection exactly as saved.
						if ( formAvailable ) {
							formCount = ( res.data.forms || [] ).length;
							renderFormFields( res.data.forms || [] );
						}
						updateFormFieldsVisibility();
					} )
					.fail( function ( xhr, status ) {
						if ( 'abort' === status ) { return; }
						$ffList.html( '<p class="wooex-form-fields-empty">Could not load the form fields.</p>' );
					} )
					.always( function () {
						$ff.removeClass( 'is-refreshing' );
					} );
			}, 250 );
		}

		function renderFormFields( forms ) {
			// A report that has never been saved starts with every field ticked,
			// as an import tool would. A saved one keeps exactly what was saved,
			// and a field it has not seen before arrives unticked and marked New,
			// so a scheduled file never changes shape on its own.
			var isNew = ! $f.find( 'input[name="id"]' ).val();
			var html  = '';
			formRendered = [];

			if ( ! forms.length ) {
				$ffList.html( '<p class="wooex-form-fields-empty">No Gravity Forms are attached to the products in this export.</p>' );
				return;
			}

			forms.forEach( function ( form ) {
				html += '<fieldset class="wooex-form-fields-form">'
					+ '<legend>' + escapeHtml( form.title ) + '</legend>';
				if ( form.not_matched ) {
					html += '<p class="description">Not used by the products picked above. Shown because fields from it are checked.</p>';
				}
				( form.fields || [] ).forEach( function ( field ) {
					var key = String( field.key );
					if ( isNew && ! formSeen[ key ] && formSelected.indexOf( key ) === -1 ) {
						formSelected.push( key );
					}
					formSeen[ key ] = true;
					formRendered.push( key );

					var checked = formSelected.indexOf( key ) !== -1;
					var fresh   = ! isNew && formOffered.indexOf( key ) === -1;
					html += '<label class="wooex-form-field-check">'
						+ '<input type="checkbox" name="form_fields[]" value="' + escapeHtml( key ) + '"' + ( checked ? ' checked' : '' ) + ' /> '
						+ escapeHtml( field.label )
						+ ( fresh ? ' <span class="wooex-badge-new">New</span>' : '' )
						+ '</label>';
				} );
				html += '</fieldset>';
			} );

			$ffList.html( html );
		}

		$ff.on( 'change', 'input[name="form_fields[]"]', function () {
			var key = String( $( this ).val() );
			var at  = formSelected.indexOf( key );
			if ( this.checked && at === -1 ) { formSelected.push( key ); }
			if ( ! this.checked && at !== -1 ) { formSelected.splice( at, 1 ); }
			// A preview on screen reruns by itself, so the table never shows
			// columns that no longer match the boxes. Debounced so checking
			// several fields in a row runs one query, not one per click.
			// Jason's call, December 9, 2026.
			if ( previewShown ) {
				clearTimeout( previewRerunTimer );
				previewRerunTimer = setTimeout( runPreview, 600 );
			}
		} );

		// The columns follow the order on screen, form by form, not the order
		// the boxes were checked in.
		//
		// Once PHP has answered, a checked key that is not on screen belongs to
		// a field or form that was deleted (PHP lists every form a checked key
		// belongs to, matched or not), so it is dropped here and the next save
		// clears it. Until PHP answers, or when the add-on is inactive, the
		// saved list goes back untouched.
		function collectFormFields() {
			if ( null === formRendered ) {
				return { selected: formSelected.slice(), offered: formOffered.slice() };
			}
			var ordered = formRendered.filter( function ( k ) { return formSelected.indexOf( k ) !== -1; } );
			var offered = formRendered.slice();
			formOffered.forEach( function ( k ) {
				if ( offered.indexOf( k ) === -1 ) { offered.push( k ); }
			} );
			return { selected: ordered, offered: offered };
		}

		$f.find( '#wooex-field-product-ids, #wooex-field-product-cat-ids, #wooex-field-product-tag-ids' )
			.on( 'change', loadFormFields );

		loadFormFields();

		updateFilterVisibility();
		updateCustomDates();
		updateDayStart();
		updateScheduleFields();
		updateScheduleGate();

		$f.find( 'select[name="type"]' ).on( 'change', updateFilterVisibility );
		$f.find( '#wooex-field-date-range' ).on( 'change', updateCustomDates );
		$f.find( '#wooex-field-date-range' ).on( 'change', updateDayStart );
		// The window moves with the range and the boundary. The moment it is
		// evaluated at moves with the schedule, because a scheduled report is
		// described at its next run. So both sets of fields refresh the note.
		$f.find( '#wooex-field-date-range, #wooex-field-day-start, input[name="date_from"], input[name="date_to"]' )
			.on( 'change', refreshRangeNote );
		$f.find( '#wooex-field-frequency, #wooex-field-time, #wooex-field-dom, #wooex-field-active' )
			.on( 'change', refreshRangeNote );
		$f.on( 'change', 'input[name="days[]"]', refreshRangeNote );
		$f.find( '#wooex-field-frequency' ).on( 'change', updateScheduleFields );
		$f.find( '#wooex-field-active' ).on( 'change', updateScheduleGate );

		// ============================================================
		// Dirty-form tracking — warn on navigate if unsaved changes
		// ============================================================
		var isDirty = false;
		var WARN_MSG = 'Changes you made may not be saved.';

		function markDirty() { isDirty = true; }
		function clearDirty() { isDirty = false; }

		// Bind after the current tick so selectWoo's init-time change events
		// (firing as it hydrates preselected options) don't dirty the form.
		setTimeout( function () {
			$f.on( 'change input', 'input, textarea, select', markDirty );
			$f.on( 'select2:select select2:unselect select2:clear', 'select', markDirty );
		}, 0 );

		// The browser's own "Leave site?" box, the one the WordPress post
		// editor shows, for every way off the page: the admin menu, Back,
		// Cancel, a reload, closing the tab. Browsers ignore the message text
		// and show their own wording. Both halves are needed: preventDefault()
		// is the current standard, returnValue is what older Safari and Chrome
		// read. A browser only shows the box once the page has had a click or a
		// keypress, which any edit is.
		//
		// Back and Cancel used to run a window.confirm() of their own first.
		// Choosing to leave there then hit this box as well, so one click asked
		// twice. They are plain links now and get this box like everything else.
		// Jason, December 9, 2026.
		window.addEventListener( 'beforeunload', function ( e ) {
			if ( ! isDirty ) { return; }
			e.preventDefault();
			e.returnValue = WARN_MSG;
			return WARN_MSG;
		} );

		function showError( msg ) {
			// msg may come from server response (e.g. res.data.message) — escape
			// to prevent DOM XSS via PHP error text or other attacker-influenced
			// content reaching .html().
			$err.html( '<p>' + escapeHtml( msg ) + '</p>' ).show();
			window.scrollTo( { top: 0, behavior: 'smooth' } );
		}

		function clientValidate() {
			$err.hide().empty();

			var name = $f.find( 'input[name="name"]' ).val().trim();
			if ( ! name ) { showError( W.i18n.name_required ); return false; }

			var active     = $( '#wooex-field-active' ).is( ':checked' );
			var recipients = $f.find( 'textarea[name="recipients"]' ).val().trim();

			if ( active ) {
				if ( ! recipients ) { showError( W.i18n.recipients_required ); return false; }
				var emails  = recipients.split( /[\s,;]+/ ).filter( Boolean );
				var emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
				for ( var i = 0; i < emails.length; i++ ) {
					if ( ! emailRe.test( emails[ i ] ) ) { showError( W.i18n.invalid_email ); return false; }
				}
			}

			if ( 'custom' === $( '#wooex-field-date-range' ).val() ) {
				var df = $f.find( 'input[name="date_from"]' ).val();
				var dt = $f.find( 'input[name="date_to"]' ).val();
				if ( ! df || ! dt ) { showError( W.i18n.custom_range_required ); return false; }
				if ( dt < df ) { showError( W.i18n.custom_range_order ); return false; }
			}

			if ( active && 'weekly' === $( '#wooex-field-frequency' ).val() ) {
				if ( 0 === $f.find( 'input[name="days[]"]:checked' ).length ) {
					showError( W.i18n.days_required );
					return false;
				}
			}

			return true;
		}

		// ============================================================
		// Review Report — inline preview of the data layer query
		// ============================================================

		var $previewDl  = $f.find( '.wooex-preview-download-btn' );
		var $emailBtn   = $f.find( '.wooex-email-export-btn' );
		var $reviewBox  = $f.find( '.wooex-review-box' );
		var $reviewOut  = $f.find( '.wooex-review-results' );
		var $reviewStat = $f.find( '.wooex-review-status' );
		var $reviewLoad = $f.find( '.wooex-review-loading' );
		var $reviewHold = $f.find( '.wooex-review-placeholder' );
		var $againBtn   = $f.find( '.wooex-review-again-btn' );

		// Download and Email Export are enabled only while a preview is valid
		// for the settings on screen. Download also needs rows to download; an
		// emailed empty export is deliberate (see Wooex_Mailer::send()), so
		// Email Export does not.
		function setPreviewReady( ready, count ) {
			$previewDl.prop( 'disabled', ! ( ready && count > 0 ) );
			$emailBtn.prop( 'disabled', ! ready );
		}

		// The last preview that is still valid for what is on the form. The
		// Email Export dialog repeats it, so you are not sending a count you
		// have not seen. Null means no preview, or one the form has since
		// invalidated — either way the dialog says the count is unknown rather
		// than quoting a stale one.
		var lastPreview = null;

		$f.on( 'click', '.wooex-review-btn', function () {
			clearTimeout( previewRerunTimer );
			runPreview();
		} );

		function runPreview() {
			var $btn = $f.find( '.wooex-review-btn' );
			var $out = $reviewOut;

			// A newer run replaces one still in flight, so a slow answer for
			// the old boxes cannot land on top of the new one.
			if ( previewXhr ) {
				previewXhr.abort();
			}

			// The box stays where it is and the spinner sits over whatever it
			// held: the first button, or the last results, dimmed.
			$btn.prop( 'disabled', true );
			setPreviewReady( false, 0 );
			$reviewHold.prop( 'hidden', true );
			$reviewLoad.prop( 'hidden', false );
			$reviewBox.addClass( 'is-loading' );
			$reviewStat.addClass( 'is-refreshing' );

			var payload = {
				action:      'wooex_review_report',
				_ajax_nonce: W.nonce,
				type:        $f.find( 'select[name="type"]' ).val(),
				filters:     collectFilters(),
				// The schedule is what sets the clock the date range resolves
				// against, so the preview lands on the same window as the note
				// above it, unsaved edits included.
				active:      isScheduled() ? 1 : 0,
				schedule:    collectSchedule(),
			};

			var xhr = previewXhr = $.post( W.ajax_url, payload );
			xhr
				.done( function ( res ) {
					if ( ! res || ! res.success ) {
						lastPreview = null;
						previewShown = false;
						var errMsg = res && res.data && res.data.message ? res.data.message : 'Preview failed.';
						showPreviewError( errMsg );
						return;
					}
					lastPreview = {
						count: res.data.count || 0,
						label: res.data.label || 'records',
					};
					renderReviewResults( $out, res.data );
					previewShown = true;
					setPreviewReady( true, res.data.count || 0 );
				} )
				.fail( function ( xhr ) {
					if ( xhr && 'abort' === xhr.statusText ) {
						return; // Replaced by a newer run, which owns the pane.
					}
					lastPreview = null;
					previewShown = false;
					var msg = 'Network error.';
					// Try to pull a useful message out of the response body —
					// the shutdown handler returns JSON for fatals, but if PHP
					// already streamed headers we'd get raw text instead.
					var body = xhr && xhr.responseText ? xhr.responseText : '';
					try {
						var parsed = body ? JSON.parse( body ) : null;
						if ( parsed && parsed.data && parsed.data.message ) {
							msg = parsed.data.message;
						}
					} catch ( e ) {
						if ( body && body.length < 500 ) {
							// Probably an HTML fatal — first 200 chars of plain text.
							msg = 'Server error: ' + body.replace( /<[^>]*>/g, '' ).slice( 0, 200 );
						} else if ( xhr && xhr.status >= 500 ) {
							msg = 'Server error — check the PHP error log for [WooExports] entries. The dataset for this range may be too large.';
						} else if ( xhr && 0 === xhr.status ) {
							msg = 'Request timed out. Try a narrower date range.';
						}
					}
					showPreviewError( msg );
				} )
				.always( function () {
					if ( previewXhr !== xhr ) {
						return; // A newer run is still going; leave the button busy.
					}
					previewXhr = null;
					$btn.prop( 'disabled', false );
					$reviewLoad.prop( 'hidden', true );
					$reviewBox.removeClass( 'is-loading' );
					$reviewStat.removeClass( 'is-refreshing' );
				} );
		}

		// An error replaces the results in the box. The bar's Preview Export
		// shows so it can be run again; Download and Email Export stay off.
		function showPreviewError( msg ) {
			$reviewStat.empty();
			$reviewBox.removeClass( 'is-empty' );
			$reviewOut.prop( 'hidden', false )
				.html( '<div class="notice notice-error inline"><p>' + escapeHtml( msg ) + '</p></div>' );
			$againBtn.prop( 'hidden', false );
		}

		// Re-edit invalidates the previewed data — force a fresh preview before
		// the user can download.
		//
		// The schedule fields are in here as well as the filters, because for a
		// scheduled report the window is resolved at the next run: changing the
		// send time moves the window without touching a single filter. The
		// Download button could go stale that way too, and quietly did.
		$f.on(
			'change input',
			'select[name="type"], [data-filter] :input, [data-filter-pair] :input, '
				+ '#wooex-field-frequency, #wooex-field-time, #wooex-field-dom, '
				+ '#wooex-field-active, input[name="days[]"]',
			function () {
				setPreviewReady( false, 0 );
				lastPreview = null;
			}
		);

		// Email Export (builder). Sends the export as configured on this page,
		// saved or not, resolved against the same moment the preview uses. So
		// the file that arrives holds the rows the preview showed.
		$f.on( 'click', '.wooex-email-export-btn', function () {
			if ( ! emailDialogReady() ) { return; }

			$err.hide().empty();

			// The one filter mistake that changes what leaves the building: an
			// incomplete Custom range resolves to every order the site has ever
			// taken. Refused here and again server-side.
			if ( 'custom' === $( '#wooex-field-date-range' ).val() ) {
				var df = $f.find( 'input[name="date_from"]' ).val();
				var dt = $f.find( 'input[name="date_to"]' ).val();
				if ( ! df || ! dt ) { showError( W.i18n.custom_range_required ); return; }
				if ( dt < df ) { showError( W.i18n.custom_range_order ); return; }
			}

			// Repeat the resolved window in the dialog. It is the sentence the
			// page already computed in PHP, so there is no second answer here.
			var $note   = $f.find( '.wooex-range-note' );
			var summary = 'The export as configured on this page will be generated and emailed as an attachment.';
			if ( $note.length && $note.is( ':visible' ) ) {
				summary += ' ' + $note.text().replace( /\s+/g, ' ' ).trim();
			}

			// Say what the last preview counted, so the dialog is the
			// look-before-you-send step rather than the button being hidden
			// behind one. A zero count is the point of the feature, so it is
			// reported like any other number.
			if ( lastPreview ) {
				summary += ' The last preview of this window found '
					+ lastPreview.count + ' '
					+ String( lastPreview.label ).toLowerCase() + '.';
			} else {
				summary += ' No preview has been run for these settings yet.';
			}

			emailDialog.open( {
				source:  'builder',
				title:   'Email Export',
				summary: summary,
				// Saved recipients are right here on the form, so there is
				// nothing to fetch. Falls back to your own address.
				recipients: ( $f.find( 'textarea[name="recipients"]' ).val() || '' ).trim(),
				payload: function () {
					return {
						name:     $f.find( 'input[name="name"]' ).val(),
						type:     $f.find( 'select[name="type"]' ).val(),
						format:   $f.find( 'select[name="format"]' ).val(),
						active:   isScheduled() ? 1 : 0,
						filters:  collectFilters(),
						schedule: collectSchedule(),
					};
				},
			} );
		} );

		// Download the preview as XLSX via a one-shot POST to admin-post.php.
		// Building the form on the fly avoids nesting inside #wooex-report-form.
		$f.on( 'click', '.wooex-preview-download-btn', function () {
			var $form = $( '<form>', { method: 'post', action: W.admin_post_url } );
			$form.append( hidden( 'action', 'wooex_download_preview' ) );
			$form.append( hidden( '_wpnonce', W.nonce_preview_dl ) );
			$form.append( hidden( 'type', $f.find( 'select[name="type"]' ).val() ) );
			$form.append( hidden( 'active', isScheduled() ? 1 : 0 ) );
			appendFilterFields( $form, 'filters', collectFilters() );
			appendFilterFields( $form, 'schedule', collectSchedule() );
			$form.appendTo( 'body' ).trigger( 'submit' ).remove();
		} );

		function hidden( name, value ) {
			return $( '<input>', { type: 'hidden', name: name, value: value == null ? '' : value } );
		}

		function appendFilterFields( $form, prefix, obj ) {
			$.each( obj, function ( key, val ) {
				var name = prefix + '[' + key + ']';
				if ( $.isArray( val ) ) {
					if ( val.length === 0 ) return; // skip empty arrays
					val.forEach( function ( v ) {
						$form.append( hidden( name + '[]', v ) );
					} );
				} else {
					$form.append( hidden( name, val ) );
				}
			} );
		}

		function renderReviewResults( $out, data ) {
			var rows  = data.rows || [];
			var count = data.count || 0;
			var time  = data.time;

			// PHP sends the label already pluralized against the true total
			// ("Orders", "Attendee"). Lowercased here because it lands
			// mid-sentence. The fallback covers an older cached script or a
			// response that predates the field.
			var label = String( data.label || 'records' ).toLowerCase();

			var stat = '<p class="wooex-review-count"><strong>' + count + '</strong> ' + escapeHtml( label );
			if ( 'undefined' !== typeof time ) stat += ' in ' + time + 's';
			stat += '.</p>';

			// Say which window produced these rows. For a scheduled report that
			// is the next run's window, not this minute's, so name the moment
			// too rather than leaving the reader to guess.
			if ( data.range ) {
				stat += '<p class="wooex-review-range">'
					+ ( data.range_at
						? 'At the next run (' + escapeHtml( data.range_at ) + ') this covers: '
						: 'Covering: ' )
					+ '<strong>' + escapeHtml( data.range ) + '</strong></p>';
			}

			$reviewStat.html( stat );
			$againBtn.prop( 'hidden', false );
			$out.prop( 'hidden', false );

			// No rows: the box keeps its empty look and says so in the middle.
			if ( ! rows.length ) {
				$reviewBox.addClass( 'is-empty' );
				$out.html( '<p class="wooex-review-none">No ' + escapeHtml( label ) + ' match these settings.</p>' );
				return;
			}
			$reviewBox.removeClass( 'is-empty' );

			var headers = Object.keys( rows[0] );
			var html = '<div class="wooex-review-table-wrap"><table class="widefat striped"><thead><tr>';
			headers.forEach( function ( h ) { html += '<th>' + escapeHtml( h ) + '</th>'; } );
			html += '</tr></thead><tbody>';
			rows.forEach( function ( r ) {
				html += '<tr>';
				headers.forEach( function ( h ) {
					html += '<td>' + escapeHtml( r[ h ] != null ? String( r[ h ] ) : '' ) + '</td>';
				} );
				html += '</tr>';
			} );
			html += '</tbody></table></div>';
			if ( count > rows.length ) {
				html += '<p><em>Showing first ' + rows.length + ' of ' + count + ' ' + escapeHtml( label ) + '.</em></p>';
			}
			$out.html( html );
		}

		// The schedule sets the moment a report's window is evaluated at, so the
		// range note, the preview and the save all need it and all need the same
		// reading of it. One collector rather than three inline copies.
		function collectSchedule() {
			return {
				frequency:    $( '#wooex-field-frequency' ).val(),
				time:         $( '#wooex-field-time' ).val(),
				days:         $f.find( 'input[name="days[]"]:checked' ).map( function () { return $( this ).val(); } ).get(),
				day_of_month: $( '#wooex-field-dom' ).val(),
			};
		}

		function isScheduled() {
			return $f.find( '#wooex-field-active' ).is( ':checked' );
		}

		function collectFilters() {
			return {
				date_range:      $( '#wooex-field-date-range' ).val(),
				date_from:       $f.find( 'input[name="date_from"]' ).val(),
				date_to:         $f.find( 'input[name="date_to"]' ).val(),
				day_start:       $f.find( 'input[name="day_start"]' ).val(),
				statuses:        collectArray( 'statuses' ),
				customer_ids:    collectArray( 'customer_ids' ),
				product_ids:     collectArray( 'product_ids' ),
				product_cat_ids: collectArray( 'product_cat_ids' ),
				product_tag_ids: collectArray( 'product_tag_ids' ),
				parent_post_ids: collectArray( 'parent_post_ids' ),
				// Column choices, carried in filters for the reason given in
				// Wooex_Data_Gravity_Forms. Sent even for other export types,
				// so switching type and back does not lose them.
				form_fields:         collectFormFields().selected,
				form_fields_offered: collectFormFields().offered,
			};
		}

		function collectArray( name ) {
			var $el = $f.find( '[name="' + name + '[]"]' );
			var v = $el.val() || [];
			return Array.isArray( v ) ? v : [ v ];
		}

		$f.on( 'submit', function ( e ) {
			e.preventDefault();
			if ( ! clientValidate() ) return;

			var $btns = $( '.wooex-submit-btn' );
			var orig  = $btns.first().text();
			$btns.prop( 'disabled', true ).text( W.i18n.saving );

			var payload = {
				action:      'wooex_save_report',
				_ajax_nonce: W.nonce,
				id:          $f.find( 'input[name="id"]' ).val(),
				name:        $f.find( 'input[name="name"]' ).val(),
				type:        $f.find( 'select[name="type"]' ).val(),
				format:      $f.find( 'select[name="format"]' ).val(),
				active:      isScheduled() ? 1 : 0,
				recipients:  $f.find( 'textarea[name="recipients"]' ).val(),
				filters:     collectFilters(),
				schedule:    collectSchedule(),
			};

			$.post( W.ajax_url, payload )
				.done( function ( res ) {
					if ( res && res.success ) {
						var wasNew = ! payload.id;
						$f.find( 'input[name="id"]' ).val( res.data.id );
						flash( 'success', res.data.message || 'Saved.' );
						clearDirty();

						// What was just saved as offered is what the next render
						// compares against, so the New badges clear on save
						// rather than on the next page load.
						formOffered = payload.filters.form_fields_offered.slice();
						if ( null !== formRendered ) { loadFormFields(); }

						if ( wasNew && window.history && window.history.replaceState ) {
							var url = new URL( window.location.href );
							url.searchParams.set( 'wooex_view', 'edit' );
							url.searchParams.set( 'id', res.data.id );
							window.history.replaceState( {}, '', url.toString() );
							$( '.wooex-builder-header h1' ).text( 'Edit Export' );
						}
					} else {
						showError( ( res && res.data && res.data.message ) || 'Save failed.' );
					}
				} )
				.fail( function () { showError( 'Network error — try again.' ); } )
				.always( function () { $btns.prop( 'disabled', false ).text( orig ); } );
		} );
	}

	// =====================================================================
	// Boot
	// =====================================================================

	// Align the toast container's left edge with #wpcontent (which moves as the
	// admin menu folds/unfolds). CSS alone can't track this because plugins /
	// themes may shift the sidebar's width.
	function positionToastArea() {
		var $area      = $( '.wooex-notice-area' );
		var $wpcontent = $( '#wpcontent' );
		if ( ! $area.length || ! $wpcontent.length ) return;
		var left = Math.round( $wpcontent[0].getBoundingClientRect().left );
		$area.css( 'left', ( left + 20 ) + 'px' );
	}

	$( function () {
		positionToastArea();
		$( window ).on( 'resize', positionToastArea );
		// WP's collapse button toggles body.folded with a CSS transition.
		$( document ).on( 'click', '#collapse-button, #collapse-menu', function () {
			setTimeout( positionToastArea, 350 );
		} );
		// Catch programmatic class changes (e.g. auto-fold breakpoint).
		if ( window.MutationObserver ) {
			new MutationObserver( positionToastArea ).observe(
				document.body,
				{ attributes: true, attributeFilter: [ 'class' ] }
			);
		}

		// Auto-dismiss any server-rendered success toast.
		$( '.wooex-notice-area .notice-success' ).each( function () {
			autoDismiss( $( this ) );
		} );

		// Before the page initialisers — both of their openers reach for it.
		// A stale script is the one failure that looks identical to a feature
		// that was never built: no error, no handler, nothing happens. PHP says
		// which version it is serving, so a mismatch is detectable and worth
		// saying out loud rather than leaving someone to guess.
		if ( W.version && W.version !== SCRIPT_VERSION ) {
			flash(
				'error',
				'Woo Exports: this page is running a cached copy of the admin script ('
					+ SCRIPT_VERSION + ') while the plugin is ' + W.version
					+ '. Hard-reload the page, and clear the site and CDN cache if it persists.'
			);
		}

		emailDialog = initEmailDialog();

		if ( $( '.wooex-reports-list' ).length ) {
			initListPage();
		}
		if ( $( '.wooex-report-builder' ).length ) {
			initBuilderPage();
		}
	} );

} )( jQuery );
