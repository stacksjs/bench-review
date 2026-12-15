import { defineStore, derived, effect, useLocalStorage } from '@stacksjs/stx'

export type AppLocale = 'en' | 'es'

defineStore('i18n', () => {
  const EN: Record<string, string> = {
    // Language switcher
    'lang.label': 'Language',
    'lang.en': 'English',
    'lang.es': 'Español',
    'lang.switch_to_en': 'Switch language to English',
    'lang.switch_to_es': 'Cambiar idioma a español',

    // Global navigation & header
    'nav.skip_to_content': 'Skip to content',
    'nav.find_judges': 'Find Judges',
    'nav.courthouses': 'Courthouses',
    'nav.court_houses': 'Court Houses',
    'nav.write_review': 'Write a Review',
    'nav.reviews': 'Reviews',
    'nav.submit_judge': 'Submit a Judge',
    'nav.open_menu': 'Open main menu',
    'nav.close_menu': 'Close menu',
    'nav.search': 'Search',
    'nav.search_placeholder': 'Search judges or courts...',
    'nav.search_judges_heading': 'Judges',
    'nav.search_courts_heading': 'Courthouses',
    'nav.search_no_matches': 'No matches. Press Enter to search all results.',
    'nav.log_in': 'Log in',
    'nav.sign_up': 'Sign up',
    'nav.admin': 'Admin',
    'nav.notifications': 'Notifications',
    'nav.mark_all_read': 'Mark all read',
    'nav.no_notifications': 'No notifications yet',
    'nav.all_caught_up': 'You\'re all caught up.',
    'nav.view_all': 'View all',
    'nav.profile': 'Profile',
    'nav.my_reviews': 'My reviews',
    'nav.settings': 'Settings',
    'nav.help_faq': 'Help & FAQ',
    'nav.sign_out': 'Sign out',
    'nav.notif_someone': 'Someone',
    'nav.notif_your_review': 'your review',
    'nav.notif_like': '{who} found "{title}" helpful',
    'nav.notif_approved': 'Your review "{title}" was approved',
    'nav.notif_rejected': 'Your review "{title}" was declined',
    'nav.notif_judge_review': 'A new review of you was published: "{title}"',
    'nav.notif_followed_review': 'New review of a judge you follow: "{title}"',
    'nav.notif_comment': '{who} commented on "{title}"',
    'nav.notif_default': 'New notification',
    'nav.just_now': 'just now',

    // Footer & newsletter
    'footer.tagline': 'Like Glassdoor for the judiciary. Reviews from clerks, attorneys, and court staff to bring transparency to the bench.',
    'footer.discover': 'Discover',
    'footer.latest_reviews': 'Latest Reviews',
    'footer.contribute': 'Contribute',
    'footer.claim_profile': 'Are you a judge? Claim your profile',
    'footer.create_account': 'Create Account',
    'footer.company': 'Company',
    'footer.about': 'About',
    'footer.faq': 'FAQ',
    'footer.contact': 'Contact',
    'footer.guidelines': 'Guidelines',
    'footer.privacy': 'Privacy',
    'footer.terms': 'Terms',
    'footer.rights': 'All rights reserved. Built with',
    'footer.newsletter_title': 'Get the weekly digest',
    'footer.newsletter_desc': 'New reviews from the past week, every Tuesday. No more than one email a week, and you can unsubscribe from any of them.',
    'footer.newsletter_email_label': 'Email address',
    'footer.newsletter_placeholder': 'you@example.com',
    'footer.newsletter_cta': 'Sign up',
    'footer.newsletter_sending': 'Signing up…',
    'footer.newsletter_done': 'You are on the list — the next digest goes out Tuesday.',
    'footer.newsletter_network_error': 'Could not reach the server — please try again.',
    'footer.newsletter_generic_error': 'Please try again.',

    // Disclaimer
    'disclaimer.body': 'Reviews on Bench Review are the opinions of individual users, not verified statements of fact, and are not endorsed by any court.',
    'disclaimer.terms': 'Terms of Service',

    // Practice areas
    'practice.all': 'All',
    'practice.all_reviews': 'All reviews',
    'practice.all_areas': 'All areas',
    'practice.criminal': 'Criminal',
    'practice.civil': 'Civil',
    'practice.family': 'Family',
    'practice.probate': 'Probate',
    'practice.appellate': 'Appellate',
    'practice.bankruptcy': 'Bankruptcy',
    'practice.other': 'Other',

    // Shared UI copy
    'common.search': 'Search',
    'common.try_again': 'Try again',
    'common.clear_filters': 'Clear filters',
    'common.write_review': 'Write a review',
    'common.read_full_review': 'Read full review',
    'common.helpful': 'Helpful',
    'common.mark_helpful': 'Mark helpful:',
    'common.report': 'Report',
    'common.discuss': 'Discuss',
    'common.comment_one': '1 comment',
    'common.comment_many': '{count} comments',
    'common.review_one': '1 review',
    'common.review_many': '{count} reviews',
    'common.no_reviews_yet': 'No reviews yet',
    'common.reviewer': 'Reviewer',
    'common.judge': 'Judge',
    'common.untitled_review': 'Untitled review',
    'common.previous': 'Previous',
    'common.next': 'Next',
    'common.previous_page': 'Previous page',
    'common.next_page': 'Next page',
    'common.show': 'Show',
    'common.hide': 'Hide',
    'common.sign_in': 'Sign in',
    'common.sign_in_to_mark_helpful': 'to mark reviews as helpful.',
    'common.like_error': 'Could not update — try again.',
    'common.sort_by': 'Sort by',
    'common.sort_recent': 'Most recent',
    'common.sort_helpful': 'Most helpful',
    'common.rated_out_of_5': 'Rated {rating} out of 5',
    'common.server_issue': 'This is a problem on our side, not with your connection to the rest of the site.',
    'common.pagination_reviews': 'Page {page} of {last} · {total} reviews',
    'common.pagination_judges': 'Page {page} of {last} · {total} judges',
    'common.pagination_courts': 'Page {page} of {last} · {total} courthouses',
    'common.view_all': 'View all',
    'common.all_arrow': 'All',

    // Homepage feed
    'home.hero_title': 'Discover judges & courtroom reviews',
    'home.hero_subtitle': 'First-hand reviews of courtroom temperament, fairness, and rulings from attorneys, clerks, and court staff.',
    'home.search_query_label': 'Judge name, courthouse, or practice area',
    'home.search_query_placeholder': 'Judge name, court, or practice area',
    'home.search_location_label': 'City or state',
    'home.search_location_placeholder': 'City or state',
    'home.welcome_back': 'Welcome back, {name}',
    'home.signed_in_subtitle': 'Signed in to Bench Review',
    'home.summary_loading': 'Share your courtroom experience with the community.',
    'home.summary_empty': 'You haven\'t written a review yet. Share your first courtroom experience.',
    'home.summary_one': 'You\'ve shared 1 review. Ready to review another judge?',
    'home.summary_many': 'You\'ve shared {count} reviews. Thanks for keeping the bench transparent.',
    'home.guest_title': 'Been in court recently?',
    'home.guest_desc': 'Help attorneys and clerks prepare before they appear. Post under your name or anonymously.',
    'home.recent_activity': 'Recent Activity',
    'home.wrote_review': 'wrote a review',
    'home.feed_load_error': 'We couldn\'t load the review feed right now.',
    'home.no_category_reviews': 'No {category} reviews yet',
    'home.no_category_desc': 'Try another practice area or be the first to write a review here.',
    'home.show_all_reviews': 'Show all reviews',
    'home.no_published_reviews': 'No published reviews yet',
    'home.no_published_desc': 'Be the first to share what it was like appearing before a judge.',
    'home.top_rated_title': 'Top-rated judges',
    'home.top_rated_subtitle': 'Highest-rated based on published reviews',
    'home.featured_title': 'Featured judges',
    'home.featured_subtitle': 'From the Bench Review directory',
    'home.explore_title': 'Explore Bench Review',
    'home.explore_judges': 'Judicial Directory',
    'home.explore_courts': 'Courthouses',
    'home.explore_submit': 'Suggest a judge',
    'home.explore_guidelines': 'Guidelines',
    'home.trending_title': 'Trending this week',
    'home.trending_subtitle': 'Most reviewed over the last 7 days',
    'home.reviews_this_week_one': '1 review this week',
    'home.reviews_this_week_many': '{count} reviews this week',
    'home.top_reviewers_title': 'Top reviewers',
    'home.top_reviewers_subtitle': 'Most active in the last 30 days',

    // Judges directory
    'judges.title': 'Judicial Directory',
    'judges.subtitle': 'Find and review judges across the United States',
    'judges.search_placeholder': 'Search by judge name, court, or location...',
    'judges.state_label': 'State',
    'judges.all_states': 'All states',
    'judges.clear_state': 'Clear state',
    'judges.any_rating': 'Any rating',
    'judges.stars_up': '{stars}★ & up',
    'judges.any_activity': 'Any activity',
    'judges.with_reviews': 'With reviews',
    'judges.without_reviews': 'Without reviews',
    'judges.empty_filtered': 'No judges match these filters',
    'judges.empty_none': 'No judges yet',
    'judges.empty_filtered_hint': 'Try broadening your search or clearing the active filters.',

    // Courthouses directory
    'courts.title': 'Court Directory',
    'courts.subtitle': 'Find courthouses across the United States',
    'courts.search_placeholder': 'Search by name, city, or state...',
    'courts.all_states_count': 'All states ({count})',
    'courts.empty_filtered': 'No courthouses match these filters',
    'courts.empty_none': 'No courthouses yet',
    'courts.empty_filtered_hint': 'Try a different state, or clear the filters to see all courthouses.',

    // Reviews feed & categories
    'reviews.title': 'Latest Reviews',
    'reviews.subtitle': 'Browse verified community reviews by practice area or recency.',
    'reviews.explore_categories': 'Explore Categories',
    'reviews.reviewed': 'reviewed',
    'reviews.empty_category_title': 'No reviews in this category yet',
    'reviews.empty_category_desc': 'Be the first to share your courtroom experience here.',
    'reviews.empty_all_desc': 'Be the first to write one.',
    'reviews.report_title': 'Report this review',
    'reviews.report_desc': 'A moderator will look at flagged reviews and decide what to do. Reporters stay anonymous to the author either way.',
    'reviews.report_reason_label': 'What\'s wrong with it?',
    'reviews.report_details_label': 'Additional details (optional)',
    'reviews.report_details_placeholder': 'Anything that would help a moderator review this...',
    'reviews.report_cancel': 'Cancel',
    'reviews.report_submit': 'Submit report',
    'reviews.report_submitting': 'Sending…',
    'reviews.report_thanks': 'Thanks — your report was sent to our moderation team.',
    'reviews.flag_off_topic': 'Off-topic — not actually about this judge',
    'reviews.flag_harassment': 'Harassment or personal attack',
    'reviews.flag_threat': 'Threat of violence',
    'reviews.flag_spam': 'Spam or promotional content',
    'reviews.flag_privacy': 'Reveals private information',
    'reviews.flag_inaccurate': 'Factually inaccurate',
    'reviews.flag_copyright': 'Copyright infringement',
    'reviews.flag_other': 'Other — see details',

    // Auth views
    'auth.login_title': 'Welcome back',
    'auth.session_expired': 'Your session expired. Please sign in again.',
    'auth.email': 'Email address',
    'auth.password': 'Password',
    'auth.confirm_password': 'Confirm password',
    'auth.full_name': 'Full name',
    'auth.remember_me': 'Remember me',
    'auth.forgot_password': 'Forgot password?',
    'auth.sign_in': 'Sign in',
    'auth.signing_in': 'Signing in...',
    'auth.not_a_member': 'Not a member?',
    'auth.create_account_link': 'Create an account',
    'auth.login_failed': 'Login failed. Please try again.',
    'auth.register_title': 'Create your account',
    'auth.password_hint': 'At least 8 characters.',
    'auth.terms_prefix': 'I am 18 or older and agree to the',
    'auth.terms_and': 'and',
    'auth.privacy_policy': 'Privacy Policy',
    'auth.creating_account': 'Creating account...',
    'auth.already_have_account': 'Already have an account?',
    'auth.err_passwords_mismatch': 'Passwords do not match.',
    'auth.err_password_short': 'Password must be at least 8 characters.',
    'auth.err_terms_required': 'Please confirm you are 18 or older and agree to the Terms of Service and Privacy Policy.',
    'auth.err_register_failed': 'Registration failed. Please try again.',

    // Review form & WYSIWYG editor
    'review_form.title': 'Write a Judge Review',
    'review_form.subtitle': 'Share your courtroom experience to help attorneys, clerks, and the public.',
    'review_form.review_title': 'Review Title',
    'review_form.review_title_placeholder': 'Brief summary of your experience',
    'review_form.overall_rating': 'Overall Rating',
    'review_form.your_review': 'Your Review',
    'review_form.professional_tone': 'Please be specific about your experience and maintain a professional tone.',
    'review_form.editor_placeholder': 'Share your experience. Type / for blocks, or just start writing...',
    'review_form.submit': 'Submit Review',
    'review_form.submitting': 'Submitting...',
    'editor.toolbar': 'Formatting toolbar',
    'editor.undo': 'Undo (⌘Z)',
    'editor.redo': 'Redo (⇧⌘Z)',
    'editor.bold': 'Bold (⌘B)',
    'editor.italic': 'Italic (⌘I)',
    'editor.link': 'Link (⌘K)',
    'editor.h2': 'Heading 2',
    'editor.h3': 'Heading 3',
    'editor.blockquote': 'Quote',
    'editor.bulletList': 'Bullet list',
    'editor.orderedList': 'Numbered list',
    'editor.justifyLeft': 'Align left',
    'editor.justifyCenter': 'Align center',
    'editor.justifyRight': 'Align right',
    'editor.link_url_label': 'Link URL',
    'editor.link_placeholder': 'https://example.com',
    'editor.link_apply': 'Apply',
    'editor.link_unlink': 'Remove link',
    'editor.link_close': 'Close',
    'editor.slash_menu_label': 'Insert block',
    'editor.slash_p': 'Paragraph',
    'editor.slash_hr': 'Divider',
  }

  const ES: Record<string, string> = {
    // Language switcher
    'lang.label': 'Idioma',
    'lang.en': 'English',
    'lang.es': 'Español',
    'lang.switch_to_en': 'Cambiar idioma a inglés',
    'lang.switch_to_es': 'Cambiar idioma a español',

    // Global navigation & header
    'nav.skip_to_content': 'Ir al contenido',
    'nav.find_judges': 'Buscar jueces',
    'nav.courthouses': 'Tribunales',
    'nav.court_houses': 'Tribunales',
    'nav.write_review': 'Escribir reseña',
    'nav.reviews': 'Reseñas',
    'nav.submit_judge': 'Sugerir un juez',
    'nav.open_menu': 'Abrir menú principal',
    'nav.close_menu': 'Cerrar menú',
    'nav.search': 'Buscar',
    'nav.search_placeholder': 'Buscar jueces o tribunales...',
    'nav.search_judges_heading': 'Jueces',
    'nav.search_courts_heading': 'Tribunales',
    'nav.search_no_matches': 'Sin resultados. Presiona Enter para buscar todo.',
    'nav.log_in': 'Iniciar sesión',
    'nav.sign_up': 'Registrarse',
    'nav.admin': 'Admin',
    'nav.notifications': 'Notificaciones',
    'nav.mark_all_read': 'Marcar todo como leído',
    'nav.no_notifications': 'Aún no hay notificaciones',
    'nav.all_caught_up': 'Estás al día.',
    'nav.view_all': 'Ver todas',
    'nav.profile': 'Perfil',
    'nav.my_reviews': 'Mis reseñas',
    'nav.settings': 'Configuración',
    'nav.help_faq': 'Ayuda y preguntas',
    'nav.sign_out': 'Cerrar sesión',
    'nav.notif_someone': 'Alguien',
    'nav.notif_your_review': 'tu reseña',
    'nav.notif_like': 'A {who} le resultó útil "{title}"',
    'nav.notif_approved': 'Tu reseña "{title}" fue aprobada',
    'nav.notif_rejected': 'Tu reseña "{title}" fue rechazada',
    'nav.notif_judge_review': 'Se publicó una nueva reseña sobre ti: "{title}"',
    'nav.notif_followed_review': 'Nueva reseña de un juez que sigues: "{title}"',
    'nav.notif_comment': '{who} comentó en "{title}"',
    'nav.notif_default': 'Nueva notificación',
    'nav.just_now': 'ahora mismo',

    // Footer & newsletter
    'footer.tagline': 'Como Glassdoor para el poder judicial. Reseñas de secretarios, abogados y personal judicial para dar transparencia a los tribunales.',
    'footer.discover': 'Explorar',
    'footer.latest_reviews': 'Últimas reseñas',
    'footer.contribute': 'Contribuir',
    'footer.claim_profile': '¿Eres juez? Reclama tu perfil',
    'footer.create_account': 'Crear cuenta',
    'footer.company': 'Empresa',
    'footer.about': 'Acerca de',
    'footer.faq': 'Preguntas frecuentes',
    'footer.contact': 'Contacto',
    'footer.guidelines': 'Normas',
    'footer.privacy': 'Privacidad',
    'footer.terms': 'Términos',
    'footer.rights': 'Todos los derechos reservados. Desarrollado con',
    'footer.newsletter_title': 'Recibe el resumen semanal',
    'footer.newsletter_desc': 'Nuevas reseñas de la última semana, todos los martes. Como máximo un correo por semana y puedes darte de baja cuando quieras.',
    'footer.newsletter_email_label': 'Correo electrónico',
    'footer.newsletter_placeholder': 'tu@ejemplo.com',
    'footer.newsletter_cta': 'Suscribirse',
    'footer.newsletter_sending': 'Suscribiendo…',
    'footer.newsletter_done': 'Ya estás en la lista: el próximo resumen sale el martes.',
    'footer.newsletter_network_error': 'No pudimos conectar con el servidor. Inténtalo de nuevo.',
    'footer.newsletter_generic_error': 'Inténtalo de nuevo.',

    // Disclaimer
    'disclaimer.body': 'Las reseñas en Bench Review son opiniones de usuarios individuales, no afirmaciones verificadas de hechos, y no están avaladas por ningún tribunal.',
    'disclaimer.terms': 'Términos del servicio',

    // Practice areas
    'practice.all': 'Todas',
    'practice.all_reviews': 'Todas las reseñas',
    'practice.all_areas': 'Todas las áreas',
    'practice.criminal': 'Penal',
    'practice.civil': 'Civil',
    'practice.family': 'Familia',
    'practice.probate': 'Sucesiones',
    'practice.appellate': 'Apelaciones',
    'practice.bankruptcy': 'Quiebras',
    'practice.other': 'Otros',

    // Shared UI copy
    'common.search': 'Buscar',
    'common.try_again': 'Intentar de nuevo',
    'common.clear_filters': 'Limpiar filtros',
    'common.write_review': 'Escribir reseña',
    'common.read_full_review': 'Leer reseña completa',
    'common.helpful': 'Útil',
    'common.mark_helpful': 'Marcar como útil:',
    'common.report': 'Reportar',
    'common.discuss': 'Comentar',
    'common.comment_one': '1 comentario',
    'common.comment_many': '{count} comentarios',
    'common.review_one': '1 reseña',
    'common.review_many': '{count} reseñas',
    'common.no_reviews_yet': 'Aún sin reseñas',
    'common.reviewer': 'Autor',
    'common.judge': 'Juez',
    'common.untitled_review': 'Reseña sin título',
    'common.previous': 'Anterior',
    'common.next': 'Siguiente',
    'common.previous_page': 'Página anterior',
    'common.next_page': 'Página siguiente',
    'common.show': 'Mostrar',
    'common.hide': 'Ocultar',
    'common.sign_in': 'Inicia sesión',
    'common.sign_in_to_mark_helpful': 'para marcar reseñas como útiles.',
    'common.like_error': 'No se pudo actualizar. Inténtalo de nuevo.',
    'common.sort_by': 'Ordenar por',
    'common.sort_recent': 'Más recientes',
    'common.sort_helpful': 'Más útiles',
    'common.rated_out_of_5': 'Calificación de {rating} sobre 5',
    'common.server_issue': 'Es un problema de nuestro lado, no de tu conexión con el resto del sitio.',
    'common.pagination_reviews': 'Página {page} de {last} · {total} reseñas',
    'common.pagination_judges': 'Página {page} de {last} · {total} jueces',
    'common.pagination_courts': 'Página {page} de {last} · {total} tribunales',
    'common.view_all': 'Ver todos',
    'common.all_arrow': 'Todos',

    // Homepage feed
    'home.hero_title': 'Descubre jueces y reseñas de tribunales',
    'home.hero_subtitle': 'Reseñas directas sobre trato en sala, imparcialidad y fallos escritas por abogados, secretarios y personal judicial.',
    'home.search_query_label': 'Nombre del juez, tribunal o área legal',
    'home.search_query_placeholder': 'Nombre del juez, tribunal o área legal',
    'home.search_location_label': 'Ciudad o estado',
    'home.search_location_placeholder': 'Ciudad o estado',
    'home.welcome_back': 'Bienvenido de nuevo, {name}',
    'home.signed_in_subtitle': 'Sesión iniciada en Bench Review',
    'home.summary_loading': 'Comparte tu experiencia en sala con la comunidad.',
    'home.summary_empty': 'Aún no has escrito una reseña. Comparte tu primera experiencia en sala.',
    'home.summary_one': 'Has compartido 1 reseña. ¿Listo para evaluar a otro juez?',
    'home.summary_many': 'Has compartido {count} reseñas. Gracias por mantener la transparencia judicial.',
    'home.guest_title': '¿Estuviste en un tribunal recientemente?',
    'home.guest_desc': 'Ayuda a abogados y secretarios a prepararse antes de comparecer. Publica con tu nombre o de forma anónima.',
    'home.recent_activity': 'Actividad reciente',
    'home.wrote_review': 'escribió una reseña',
    'home.feed_load_error': 'No pudimos cargar las reseñas en este momento.',
    'home.no_category_reviews': 'Aún no hay reseñas de {category}',
    'home.no_category_desc': 'Prueba otra área legal o sé el primero en escribir una reseña aquí.',
    'home.show_all_reviews': 'Ver todas las reseñas',
    'home.no_published_reviews': 'Aún no hay reseñas publicadas',
    'home.no_published_desc': 'Sé el primero en compartir cómo fue comparecer ante un juez.',
    'home.top_rated_title': 'Jueces mejor valorados',
    'home.top_rated_subtitle': 'Mayor puntuación según reseñas publicadas',
    'home.featured_title': 'Jueces destacados',
    'home.featured_subtitle': 'Del directorio de Bench Review',
    'home.explore_title': 'Explorar Bench Review',
    'home.explore_judges': 'Directorio judicial',
    'home.explore_courts': 'Tribunales',
    'home.explore_submit': 'Sugerir un juez',
    'home.explore_guidelines': 'Normas',
    'home.trending_title': 'Tendencia esta semana',
    'home.trending_subtitle': 'Más reseñados en los últimos 7 días',
    'home.reviews_this_week_one': '1 reseña esta semana',
    'home.reviews_this_week_many': '{count} reseñas esta semana',
    'home.top_reviewers_title': 'Colaboradores destacados',
    'home.top_reviewers_subtitle': 'Más activos en los últimos 30 días',

    // Judges directory
    'judges.title': 'Directorio Judicial',
    'judges.subtitle': 'Encuentra y califica jueces en todo Estados Unidos',
    'judges.search_placeholder': 'Buscar por nombre de juez, tribunal o ubicación...',
    'judges.state_label': 'Estado',
    'judges.all_states': 'Todos los estados',
    'judges.clear_state': 'Quitar estado',
    'judges.any_rating': 'Cualquier calificación',
    'judges.stars_up': '{stars}★ o más',
    'judges.any_activity': 'Cualquier actividad',
    'judges.with_reviews': 'Con reseñas',
    'judges.without_reviews': 'Sin reseñas',
    'judges.empty_filtered': 'Ningún juez coincide con estos filtros',
    'judges.empty_none': 'Aún no hay jueces',
    'judges.empty_filtered_hint': 'Prueba ampliar tu búsqueda o limpiar los filtros activos.',

    // Courthouses directory
    'courts.title': 'Directorio de Tribunales',
    'courts.subtitle': 'Encuentra tribunales en todo Estados Unidos',
    'courts.search_placeholder': 'Buscar por nombre, ciudad o estado...',
    'courts.all_states_count': 'Todos los estados ({count})',
    'courts.empty_filtered': 'Ningún tribunal coincide con estos filtros',
    'courts.empty_none': 'Aún no hay tribunales',
    'courts.empty_filtered_hint': 'Prueba otro estado o limpia los filtros para ver todos los tribunales.',

    // Reviews feed & categories
    'reviews.title': 'Últimas Reseñas',
    'reviews.subtitle': 'Explora reseñas verificadas de la comunidad por área legal o fecha.',
    'reviews.explore_categories': 'Explorar categorías',
    'reviews.reviewed': 'reseñó',
    'reviews.empty_category_title': 'Aún no hay reseñas en esta categoría',
    'reviews.empty_category_desc': 'Sé el primero en compartir tu experiencia en sala aquí.',
    'reviews.empty_all_desc': 'Sé el primero en escribir una.',
    'reviews.report_title': 'Reportar esta reseña',
    'reviews.report_desc': 'Un moderador revisará los reportes y decidirá qué acción tomar. Tu identidad permanece anónima ante el autor.',
    'reviews.report_reason_label': '¿Cuál es el problema?',
    'reviews.report_details_label': 'Detalles adicionales (opcional)',
    'reviews.report_details_placeholder': 'Cualquier información que ayude al equipo de moderación...',
    'reviews.report_cancel': 'Cancelar',
    'reviews.report_submit': 'Enviar reporte',
    'reviews.report_submitting': 'Enviando…',
    'reviews.report_thanks': 'Gracias: tu reporte fue enviado al equipo de moderación.',
    'reviews.flag_off_topic': 'Fuera de tema — no trata realmente sobre este juez',
    'reviews.flag_harassment': 'Acoso o ataque personal',
    'reviews.flag_threat': 'Amenaza de violencia',
    'reviews.flag_spam': 'Spam o contenido promocional',
    'reviews.flag_privacy': 'Revela información privada',
    'reviews.flag_inaccurate': 'Inexactitud factual',
    'reviews.flag_copyright': 'Infracción de derechos de autor',
    'reviews.flag_other': 'Otro — ver detalles',

    // Auth views
    'auth.login_title': 'Bienvenido de nuevo',
    'auth.session_expired': 'Tu sesión ha expirado. Inicia sesión de nuevo.',
    'auth.email': 'Correo electrónico',
    'auth.password': 'Contraseña',
    'auth.confirm_password': 'Confirmar contraseña',
    'auth.full_name': 'Nombre completo',
    'auth.remember_me': 'Recordarme',
    'auth.forgot_password': '¿Olvidaste tu contraseña?',
    'auth.sign_in': 'Iniciar sesión',
    'auth.signing_in': 'Iniciando sesión...',
    'auth.not_a_member': '¿Aún no tienes cuenta?',
    'auth.create_account_link': 'Crear una cuenta',
    'auth.login_failed': 'No se pudo iniciar sesión. Inténtalo de nuevo.',
    'auth.register_title': 'Crea tu cuenta',
    'auth.password_hint': 'Al menos 8 caracteres.',
    'auth.terms_prefix': 'Tengo 18 años o más y acepto los',
    'auth.terms_and': 'y la',
    'auth.privacy_policy': 'Política de privacidad',
    'auth.creating_account': 'Creando cuenta...',
    'auth.already_have_account': '¿Ya tienes una cuenta?',
    'auth.err_passwords_mismatch': 'Las contraseñas no coinciden.',
    'auth.err_password_short': 'La contraseña debe tener al menos 8 caracteres.',
    'auth.err_terms_required': 'Confirma que tienes 18 años o más y aceptas los Términos del servicio y la Política de privacidad.',
    'auth.err_register_failed': 'No se pudo completar el registro. Inténtalo de nuevo.',

    // Review form & WYSIWYG editor
    'review_form.title': 'Escribir reseña de un juez',
    'review_form.subtitle': 'Comparte tu experiencia en sala para ayudar a abogados, secretarios y al público.',
    'review_form.review_title': 'Título de la reseña',
    'review_form.review_title_placeholder': 'Resumen breve de tu experiencia',
    'review_form.overall_rating': 'Calificación general',
    'review_form.your_review': 'Tu reseña',
    'review_form.professional_tone': 'Sé específico sobre tu experiencia y mantén un tono profesional.',
    'review_form.editor_placeholder': 'Comparte tu experiencia. Escribe / para bloques o empieza a redactar...',
    'review_form.submit': 'Publicar reseña',
    'review_form.submitting': 'Publicando...',
    'editor.toolbar': 'Barra de formato',
    'editor.undo': 'Deshacer (⌘Z)',
    'editor.redo': 'Rehacer (⇧⌘Z)',
    'editor.bold': 'Negrita (⌘B)',
    'editor.italic': 'Cursiva (⌘I)',
    'editor.link': 'Enlace (⌘K)',
    'editor.h2': 'Encabezado 2',
    'editor.h3': 'Encabezado 3',
    'editor.blockquote': 'Cita',
    'editor.bulletList': 'Lista con viñetas',
    'editor.orderedList': 'Lista numerada',
    'editor.justifyLeft': 'Alinear a la izquierda',
    'editor.justifyCenter': 'Centrar',
    'editor.justifyRight': 'Alinear a la derecha',
    'editor.link_url_label': 'URL del enlace',
    'editor.link_placeholder': 'https://ejemplo.com',
    'editor.link_apply': 'Aplicar',
    'editor.link_unlink': 'Quitar enlace',
    'editor.link_close': 'Cerrar',
    'editor.slash_menu_label': 'Insertar bloque',
    'editor.slash_p': 'Párrafo',
    'editor.slash_hr': 'Separador',
  }

  const MESSAGES: Record<AppLocale, Record<string, string>> = {
    en: EN,
    es: ES,
  }

  function normalizeLocale(raw: unknown): AppLocale | null {
    if (typeof raw !== 'string') return null
    const lower = raw.trim().toLowerCase()
    if (lower === 'es' || lower.startsWith('es-')) return 'es'
    if (lower === 'en' || lower.startsWith('en-')) return 'en'
    return null
  }

  function detectInitialLocale(): AppLocale {
    if (typeof window !== 'undefined') {
      const fromUrl = normalizeLocale(new URLSearchParams(window.location.search).get('lang'))
      if (fromUrl) return fromUrl
    }
    if (typeof navigator !== 'undefined' && navigator.language) {
      const fromBrowser = normalizeLocale(navigator.language)
      if (fromBrowser) return fromBrowser
    }
    return 'en'
  }

  const storedLocale = useLocalStorage<string>('bench-review:locale', '')

  // Honour an explicit ?lang=es / ?lang=en override on arrival and persist it.
  if (typeof window !== 'undefined') {
    const queryLang = normalizeLocale(new URLSearchParams(window.location.search).get('lang'))
    if (queryLang && storedLocale() !== queryLang)
      storedLocale.set(queryLang)
  }

  const locale = derived<AppLocale>(() => {
    const saved = normalizeLocale(storedLocale())
    return saved ?? detectInitialLocale()
  })

  const isEnglish = derived<boolean>(() => locale() === 'en')
  const isSpanish = derived<boolean>(() => locale() === 'es')

  effect(() => {
    const current = locale()
    if (typeof document !== 'undefined' && document.documentElement)
      document.documentElement.lang = current
  })

  function setLocale(next: AppLocale): void {
    const normalized = normalizeLocale(next) ?? 'en'
    storedLocale.set(normalized)
  }

  function toggleLocale(): void {
    setLocale(locale() === 'es' ? 'en' : 'es')
  }

  function t(key: string, params?: Record<string, string | number>): string {
    const current = locale()
    const dict = MESSAGES[current] || EN
    let template = dict[key] ?? EN[key] ?? key
    if (params) {
      for (const [name, value] of Object.entries(params))
        template = template.replaceAll(`{${name}}`, String(value))
    }
    return template
  }

  function formatDate(dateStr: string | null | undefined, options?: Intl.DateTimeFormatOptions): string {
    if (!dateStr) return ''
    const d = new Date(dateStr)
    if (Number.isNaN(d.getTime())) return ''
    const tag = locale() === 'es' ? 'es-ES' : 'en-US'
    return d.toLocaleDateString(tag, options ?? { year: 'numeric', month: 'short', day: 'numeric' })
  }

  function formatPracticeArea(area: string | null | undefined): string {
    if (!area) return ''
    const key = area.trim().toLowerCase()
    const translated = t(`practice.${key}`)
    return translated === `practice.${key}` ? area.charAt(0).toUpperCase() + area.slice(1) : translated
  }

  function getDictionaries(): Record<AppLocale, Record<string, string>> {
    return MESSAGES
  }

  return {
    locale,
    isEnglish,
    isSpanish,
    setLocale,
    toggleLocale,
    t,
    formatDate,
    formatPracticeArea,
    getDictionaries,
  }
})
